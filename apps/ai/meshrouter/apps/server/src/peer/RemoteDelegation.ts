import {
  CommandId,
  MessageId,
  NodeId,
  RuntimeRequestId,
  type EnvironmentId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@meshrouter/contracts/baseSchemas";
import { canonicalJsonDigest } from "@meshrouter/contracts/canonicalDigest";
import type {
  OrchestrationV2RemoteTaskChild,
  OrchestrationV2Subagent,
} from "@meshrouter/contracts/orchestrationV2";
import {
  OrchestratorMcpCapabilitiesInput,
  OrchestratorMcpCapabilitiesResult,
  OrchestratorMcpFailure,
  type OrchestratorMcpDelegateTaskInput,
  type OrchestratorMcpProviderCapability,
  type OrchestratorMcpTaskCancelResult,
  type OrchestratorMcpThreadRun,
  type OrchestratorMcpThreadSendInput,
  type OrchestratorMcpThreadSendResult,
  type OrchestratorMcpThreadTimelineItem,
  type OrchestratorMcpUnreachedComputer,
} from "@meshrouter/contracts/orchestratorMcp";
import { OLD_TOOL } from "@meshrouter/contracts/legacyNames";
import {
  type ProviderInstanceId,
  ProviderDriverKind,
} from "@meshrouter/contracts/providerInstance";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import * as HandoffGit from "./handoff/HandoffGit.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Tool from "effect/ai/Tool";
import * as IdAllocator from "@meshrouter/provider-core/server/IdAllocator";
import { withExecutedModelNote } from "@meshrouter/provider-core/server/subagentProjection";
import * as KeyedLock from "@meshrouter/shared/KeyedLock";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { MAX_DELEGATED_BUNDLE_BYTES, ProjectToolkit } from "../mcp/toolkits/project/tools.ts";
import {
  providerOptionDescriptors,
  resolveInteractionMode,
  resolveRuntimeMode,
  taskPrompt,
  withoutAgentModePicks,
} from "../mcp/delegatedTaskModes.ts";
import { MAX_WAIT_TIMEOUT_MS } from "../mcp/threadAccess.ts";
import { helperLimitFailure } from "../mcp/helperLimitFailure.ts";
import { chooseLinkedAccount } from "../mcp/taskAccountChoice.ts";
import { followUpOwnerRun } from "../orchestration-v2/CommandPolicy.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { HelperPlaceHeld, OrchestratorHelperLimitError } from "../orchestration-v2/HelperPlaces.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import { forkParked } from "../serverActivation.ts";
import * as PeerForwarding from "./PeerForwarding.ts";
import { type LaunchIntent, makeLaunchIntents } from "./remoteLaunchIntents.ts";
import {
  REMOTE_QUESTION_MESSAGE_PREFIX,
  remoteQuestionNotice,
  remoteQuestionPrefix,
} from "./remoteQuestion.ts";
import * as PeerLinks from "./PeerLinks.ts";
import * as PeerMcpClient from "./PeerMcpClient.ts";

/** How long one follow of a remote task waits on its thread there before checking again. */
const FOLLOW_WAIT_MS = MAX_WAIT_TIMEOUT_MS;
const PENDING_WAIT_MS = 15 * 1_000;
/** A linked environment that stops answering is retried, backing off to this. */
const FOLLOW_MAX_BACKOFF = Duration.minutes(5);
/** A follower that hits this many defects in a row fails its task instead of retrying. */
const FOLLOW_MAX_DEFECTS = 3;
/** How a follower retries; tests step it by hand. */
export const FollowRetrySchedule = Context.Reference<Schedule.Schedule<unknown>>(
  "meshrouter/peer/RemoteDelegation/FollowRetrySchedule",
  {
    defaultValue: () =>
      Schedule.exponential(Duration.seconds(2)).pipe(
        Schedule.modifyDelay(({ duration }) =>
          Effect.succeed(Duration.min(duration, FOLLOW_MAX_BACKOFF)),
        ),
      ),
  },
);

type ThreadScope = McpInvocationContext.McpThreadInvocationScope;

/** `orchestrator_capabilities` there. Its toolkit imports this module, so it is described here. */
const RemoteCapabilitiesTool = Tool.make("orchestrator_capabilities", {
  parameters: OrchestratorMcpCapabilitiesInput,
  success: OrchestratorMcpCapabilitiesResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
});

export const legacyPreflightWarning =
  "The linked computer is too old to check the project and base branch before launch.";
export const worktreeRecovery = (remote: OrchestrationV2RemoteTaskChild) =>
  `Partial work is in thread ${remote.threadId} on the linked computer. Open that thread, commit the work in its worktree, push a new branch to a shared Git remote, then fetch it on the lead computer.`;

// The linked computer names the tool as the call did.
const NO_PROJECT_CHECK = new RegExp(
  `^(?:Tool ['"]${OLD_TOOL}delegated_project_check['"] not found|Unknown tool:? ['"]?${OLD_TOOL}delegated_project_check['"]?)[.]?$`,
  "i",
);
const lacksProjectCheck = (error: OrchestratorMcpFailure) =>
  error.code === "invalid_request" && NO_PROJECT_CHECK.test(error.message);

/** A peer whose project check is from before it took the account. */
const refusesCheckedAccount = (error: OrchestratorMcpFailure) =>
  error.code === "invalid_request" &&
  error.message.startsWith(`Invalid parameters for tool '${OLD_TOOL}delegated_project_check':`) &&
  error.message.includes('"providerInstanceId"');

const recordedTaskUnavailable = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message:
    "This request was recorded, but the task could not be read. Check its status before retrying.",
});

const placesUnavailable = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message: "Unable to check how many helpers this job has running. The helper was not started.",
});

/**
 * `delegate_task` to a linked environment. The task's child is an ordinary
 * thread there, launched through the link; the parent here records the task
 * like a local one, without a child thread, and a follower completes it when
 * the thread there ends, so the parent wakes as it would for a local child.
 */
export class RemoteDelegation extends Context.Service<
  RemoteDelegation,
  {
    readonly delegate: (
      scope: ThreadScope,
      input: OrchestratorMcpDelegateTaskInput & {
        readonly target: NonNullable<OrchestratorMcpDelegateTaskInput["target"]> & {
          readonly environmentId: EnvironmentId;
        };
      },
    ) => Effect.Effect<{ readonly taskId: NodeId }, OrchestratorMcpFailure>;
    /**
     * Runs a `mesh_thread_send` to `threadId` there. When that thread is an idle helper of the
     * calling thread, the send starts it again, so it needs a place in the job here too.
     */
    readonly sending: <A, E, R>(
      scope: McpInvocationContext.McpInvocationScope,
      environmentId: EnvironmentId,
      threadId: ThreadId,
      send: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | OrchestratorMcpFailure, R>;
    /**
     * A `mesh_thread_send` there that started or queued a run on the thread of
     * one of this thread's tasks that has its result: like a follow-up to a
     * finished child here, that run is a new task, whose id the send returns.
     * Any other send is returned as it came.
     */
    readonly followUp: (
      scope: McpInvocationContext.McpInvocationScope,
      environmentId: EnvironmentId,
      request: Pick<OrchestratorMcpThreadSendInput, "message" | "clientRequestId">,
      sent: OrchestratorMcpThreadSendResult,
    ) => Effect.Effect<OrchestratorMcpThreadSendResult, OrchestratorMcpFailure>;
    /**
     * Stops the task's thread there, then completes it here as cancelled. A
     * task that already has its result keeps it; its thread there is still
     * stopped, as cancelling a local task stops follow-up work on its child.
     */
    readonly cancel: (
      scope: ThreadScope,
      task: OrchestrationV2Subagent,
      input: {
        readonly reason?: string | undefined;
        readonly clientRequestId?: string | undefined;
      },
    ) => Effect.Effect<OrchestratorMcpTaskCancelResult, OrchestratorMcpFailure>;
    /**
     * The task’s live status or a reason the linked computer could not report it.
     */
    readonly runStatus: (
      scope: ThreadScope,
      task: OrchestrationV2Subagent,
    ) => Effect.Effect<OrchestratorMcpThreadRun["status"] | { readonly problem: string } | null>;
    /**
     * Passes another environment's "Stop whole job" on to the linked environments that have not
     * had it: a helper this one launched there leaves no record here either. Returns those that
     * could not be told.
     */
    readonly passJobStop: (input: {
      readonly scope: McpInvocationContext.McpInvocationScope;
      readonly job: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
      /** The environments that passed the stop on before this one. */
      readonly via: ReadonlyArray<EnvironmentId>;
      readonly requestId: string;
    }) => Effect.Effect<ReadonlyArray<OrchestratorMcpUnreachedComputer>>;
    /**
     * Follows every open remote task until it ends, including after a
     * restart, and a finished one again when a Stop here owes it a stop there.
     */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("meshrouter/peer/RemoteDelegation") {}

/** The other side refused because the thread there runs above this caller's modes. */
const isModeRefusal = (error: OrchestratorMcpFailure) =>
  error.code === "runtime_mode_escalation_denied" ||
  error.code === "interaction_mode_escalation_denied";

/**
 * Refusals that following again cannot change: the link was revoked, expired
 * or forgotten, or the thread or run there is gone. Anything else (the other
 * machine asleep, a dropped route) is worth retrying.
 */
const isFinal = (error: OrchestratorMcpFailure) =>
  error.code === "capability_denied" ||
  error.code === "thread_not_found" ||
  error.code === "run_not_found";

const isOrchestratorMcpFailure = Schema.is(OrchestratorMcpFailure);
const isHelperLimitError = Schema.is(OrchestratorHelperLimitError);
const isSpentBudget = (error: unknown) => isHelperLimitError(error) && error.limit === "tokens";

// Shorter than the effect's own limit, so a silent computer is named rather than timing it out.
const LINKED_JOB_STOP_TIMEOUT = Duration.seconds(15);
/** Each environment that passes the stop on waits this much less than the one before it. */
const JOB_STOP_TIMEOUT_STEP = Duration.seconds(5);
/** How many environments may pass one stop on, as many as its `via` carries. */
const MAX_JOB_STOP_PASSES = 8;
const STATUS_TIMEOUT = Duration.seconds(10);
// Together under a minute, after which common MCP clients give up on the lead's call.
const CHECK_TIMEOUT_MS = 30_000;
const LAUNCH_TIMEOUT = Duration.seconds(25);
/** No agent waits on a launch asked for again, so a slow computer gets longer to answer it. */
const LAUNCH_AGAIN_TIMEOUT = Duration.minutes(2);

const checkTimedOut = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message: `The linked computer did not finish the checks within ${CHECK_TIMEOUT_MS / 1_000} seconds. Nothing was started there. Try again later.`,
});

const requestIdUsed = new OrchestratorMcpFailure({
  code: "invalid_request",
  message: "This request ID was already used. Check the original task before starting another.",
});

const launchUnconfirmed = (clientRequestId: string) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: `The linked computer did not confirm the launch, so its outcome is unknown: the task may be running there. MeshRouter keeps asking and records the task once that computer answers. To look it up, repeat delegate_task with the same clientRequestId (${clientRequestId}). A new one could start the task twice.`,
  });

const unreachedLink = (link: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}): OrchestratorMcpUnreachedComputer => ({ environmentId: link.environmentId, label: link.label });

const make = Effect.gen(function* () {
  const followRetry = yield* FollowRetrySchedule;
  const forwarding = yield* PeerForwarding.PeerForwarding;
  const links = yield* PeerLinks.PeerLinks;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const git = yield* HandoffGit.HandoffGit;
  const fs = yield* FileSystem.FileSystem;
  const repositoryIdentities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const random = yield* SecureRandom.SecureRandom;
  const hereId = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );
  // Followers live as long as this service, so shutting down stops them.
  const followers = yield* Scope.Scope;
  const resultLocks = yield* KeyedLock.make<string>();
  const recoveryNotices = new Map<NodeId, string>();

  // One follower runs per open task and holds what it read across a wait of
  // up to FOLLOW_WAIT_MS, so it reads its own task, never the parent's whole
  // task list: a parent with thousands of tasks made every restart decode
  // that list once per open task at the same time and ran out of heap.
  const readTask = (parentThreadId: ThreadId, taskId: NodeId) =>
    threads
      .getThreadRecords(parentThreadId, ["subagents"], { subagentIds: [taskId] })
      .pipe(Effect.map(({ thread, subagents }) => ({ thread, task: subagents[0] })));

  /** The peer's project with this thread's repository, or the one the caller named. */
  const resolveRemoteProject = Effect.fn("RemoteDelegation.resolveRemoteProject")(function* (
    scope: ThreadScope,
    environmentId: EnvironmentId,
    parentProjectId: ProjectId,
    requested: ProjectId | undefined,
  ): Effect.fn.Return<ProjectId, OrchestratorMcpFailure> {
    if (requested !== undefined) return requested;
    const here = yield* projects.getById(parentProjectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    // The project's own identity is a one-minute cache that reads blank when
    // cold, so resolve it here, as the other side's mesh_project_list does.
    const key =
      here === undefined
        ? undefined
        : (yield* repositoryIdentities
            .resolve(here.workspaceRoot)
            .pipe(Effect.orElseSucceed(() => null)))?.canonicalKey;
    if (key === undefined) {
      return yield* new OrchestratorMcpFailure({
        code: "target_required",
        message: "Pass target.projectId: this thread's project has no repository to match there.",
      });
    }
    const matches: Array<{ readonly id: ProjectId; readonly title: string }> = [];
    let cursor: number | null = 0;
    while (cursor !== null) {
      const listed: Tool.Success<typeof ProjectToolkit.tools.mesh_project_list> =
        yield* forwarding.call(scope, ProjectToolkit.tools.mesh_project_list, environmentId, {
          cursor,
          limit: 100,
        });
      matches.push(
        ...listed.projects.filter((project) => project.repositoryIdentity?.canonicalKey === key),
      );
      cursor = listed.nextCursor;
    }
    if (matches.length === 1) return matches[0]!.id;
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        matches.length === 0
          ? `No project there has this repository (${key}). Pass target.projectId; mesh_project_list with this environmentId lists them. To bring the repository there, use mesh_project_clone and then mesh_project_create with this environmentId.`
          : `Several projects there have this repository: ${matches.map((project) => `${project.title} (${project.id})`).join(", ")}. Pass target.projectId.`,
    });
  });

  /** The instance there of the driver the caller named, preferring the one this thread runs on, as a task here does. */
  const resolveRemoteInstance = Effect.fn("RemoteDelegation.resolveRemoteInstance")(function* (
    providers: ReadonlyArray<OrchestratorMcpProviderCapability>,
    requested: {
      readonly driverKind: ProviderDriverKind | undefined;
      readonly providerInstanceId: ProviderInstanceId | undefined;
      readonly inheritedInstanceId: ProviderInstanceId;
    },
  ) {
    if (requested.providerInstanceId !== undefined) {
      const named = providers.find(
        (provider) => provider.providerInstanceId === requested.providerInstanceId,
      );
      if (named === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "provider_unavailable",
          message: `Account ${requested.providerInstanceId} was not found there.`,
        });
      if (requested.driverKind !== undefined && named.driverKind !== requested.driverKind) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Provider instance ${named.providerInstanceId} there uses driver ${named.driverKind}, not ${requested.driverKind}.`,
        });
      }
      return named.providerInstanceId;
    }
    // The same id there is another account, so the person never chose it by running on it here.
    const askForAccount = new OrchestratorMcpFailure({
      code: "provider_unavailable",
      message:
        "Nothing was started: the account that would run this there costs extra, or does not say. Ask the user which account to use, then pass it as target.providerInstanceId.",
    });
    if (requested.driverKind === undefined) {
      const same = providers.find(
        (provider) => provider.providerInstanceId === requested.inheritedInstanceId,
      );
      if (same === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "provider_unavailable",
          message: `Account ${requested.inheritedInstanceId} was not found there. Pass target.providerInstanceId.`,
        });
      if (same.costsExtra !== false) return yield* askForAccount;
      return requested.inheritedInstanceId;
    }
    const candidates = providers.filter(
      (provider) => provider.driverKind === requested.driverKind && provider.canRunChildTask,
    );
    if (candidates.length === 0) {
      return yield* new OrchestratorMcpFailure({
        code: "provider_unavailable",
        message: `No instance of driver ${requested.driverKind} there can run a child task. orchestrator_capabilities with this environmentId lists its providers.`,
      });
    }
    const chosen = chooseLinkedAccount(candidates, requested.inheritedInstanceId);
    if (chosen === undefined) return yield* askForAccount;
    return chosen;
  });

  /** Holds a place, until the scope closes, for a helper that starts in a linked environment. */
  const holdRawPlace = (id: string, threadId: ThreadId) =>
    Effect.acquireRelease(threads.helperPlaces.hold(id, threadId), (release) => release);
  const holdPlace = (id: string, threadId: ThreadId) =>
    holdRawPlace(id, threadId).pipe(
      Effect.mapError((error) => helperLimitFailure(error) ?? placesUnavailable),
    );

  const launchIntents = yield* makeLaunchIntents;
  const launchLocks = yield* KeyedLock.make<CommandId>();
  const recovering = new Set<CommandId>();

  /** Asking again with the same request id returns the helper the first ask started. */
  const launchThere = (scope: ThreadScope, intent: LaunchIntent, timeout: Duration.Duration) =>
    forwarding
      .call(
        scope,
        ProjectToolkit.tools.mesh_thread_launch,
        intent.environmentId,
        intent.launch as Tool.Parameters<typeof ProjectToolkit.tools.mesh_thread_launch>,
      )
      .pipe(
        Effect.provideService(HelperPlaceHeld, true),
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () => Effect.fail(PeerMcpClient.transportFailure.replyLost),
        }),
      );

  /** That computer said no, so no helper runs there. A link gone from here says nothing about that. */
  const launchRefused = (environmentId: EnvironmentId, error: OrchestratorMcpFailure) =>
    error.code === "invalid_request"
      ? links.get(environmentId).pipe(
          Effect.map(Option.isSome),
          Effect.orElseSucceed(() => false),
        )
      : Effect.succeed(error.code !== "orchestration_error");

  const remoteChildOf = Effect.fnUntraced(function* (
    intent: LaunchIntent,
    launched: Tool.Success<typeof ProjectToolkit.tools.mesh_thread_launch>,
  ) {
    const link = yield* links.get(intent.environmentId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    const child: OrchestrationV2RemoteTaskChild = {
      environmentId: intent.environmentId,
      threadId: launched.threadId,
      label: link?.label ?? intent.environmentId,
      title: (intent.launch as { readonly title: string }).title,
      ...(intent.preflightSkipped === true ? { preflightSkipped: true as const } : {}),
      ...(intent.returnWorktree === true ? { returnWorktree: true as const } : {}),
      ...(launched.runId === null ? {} : { runId: launched.runId }),
    };
    return child;
  });

  const recordTask = (
    intent: LaunchIntent,
    parentRun: { readonly id: RunId; readonly rootNodeId: NodeId },
    launched: Tool.Success<typeof ProjectToolkit.tools.mesh_thread_launch>,
    remoteChild: OrchestrationV2RemoteTaskChild,
    recovered: boolean,
  ) =>
    threads.dispatch({
      type: "delegated_task.remote.request",
      commandId: intent.commandId,
      parentThreadId: intent.scope.thread.threadId,
      parentRunId: parentRun.id,
      parentNodeId: parentRun.rootNodeId,
      task: intent.task,
      ...(intent.checks === undefined ? {} : { checks: intent.checks }),
      ...(intent.title === undefined ? {} : { title: intent.title }),
      // The driver runs there; this side only labels the task with it.
      driver: ProviderDriverKind.make("remote"),
      modelSelection: launched.modelSelection,
      remoteChild,
      completionWake: intent.completionWake,
      ...(recovered ? { recovered: true } : {}),
    });

  /** Launches a saved intent, then records its task here and follows it. */
  const launchAndRecord = Effect.fn("RemoteDelegation.launchAndRecord")(function* (
    scope: ThreadScope,
    parentRun: { readonly id: RunId; readonly rootNodeId: NodeId },
    key: string,
    intent: LaunchIntent,
    /** An earlier ask sent this launch and never heard what came of it. */
    again: boolean,
  ) {
    const { commandId, environmentId } = intent;
    const launched = yield* launchThere(scope, intent, LAUNCH_TIMEOUT).pipe(
      Effect.catch(
        Effect.fnUntraced(function* (error: OrchestratorMcpFailure) {
          const settled = again
            ? yield* launchRefused(environmentId, error)
            : !PeerMcpClient.outcomeUnknown(error);
          if (settled) {
            // The caller hears it failed, so it is not asked for again.
            yield* launchIntents.remove(commandId);
            return yield* error;
          }
          yield* recoverLaunch(intent).pipe(Effect.forkIn(followers));
          return yield* launchUnconfirmed(key);
        }),
      ),
      Effect.catchIf(
        (error) =>
          intent.returnWorktree === true &&
          error.code === "invalid_request" &&
          error.message.includes("baseRef"),
        () =>
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              'This linked environment does not yet support isolation "worktree" on delegate_task. Update the peer, omit isolation, or use mesh_thread_launch with environmentId and an explicit workspaceStrategy.baseRef.',
          }),
      ),
    );
    const remoteChild = yield* remoteChildOf(intent, launched);
    const recorded = yield* recordTask(intent, parentRun, launched, remoteChild, false).pipe(
      // The cause goes to the log; the caller learns only that recording failed.
      Effect.tapError((cause) =>
        Effect.logWarning("remote-delegation.record-failed", {
          parentThreadId: scope.thread.threadId,
          cause,
        }),
      ),
      Effect.mapError(
        () =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Unable to record the delegated task.",
          }),
      ),
      // Nothing here follows a thread the task was never recorded for, so stop it there.
      Effect.tapError(() =>
        stopThere(followScope(scope.thread, remoteChild), remoteChild, "stop").pipe(
          Effect.andThen(launchIntents.remove(commandId)),
          Effect.ignoreCause({ log: true }),
        ),
      ),
    );
    yield* launchIntents.remove(commandId);
    const taskEvent = recorded.storedEvents.find(
      (stored) => stored.event.type === "subagent.updated",
    );
    const taskId =
      taskEvent?.event.type === "subagent.updated"
        ? taskEvent.event.payload.id
        : // A replayed request recorded the task the first time.
          yield* threads
            .getThreadRecords(scope.thread.threadId, ["subagents"], {
              subagentRemoteChild: { environmentId, threadId: launched.threadId },
            })
            .pipe(
              Effect.map(({ subagents }) => subagents[0]?.id),
              Effect.orElseSucceed(() => undefined),
            );
    if (taskId === undefined) {
      return yield* new OrchestratorMcpFailure({
        code: "orchestration_error",
        message: "The delegated task was not recorded.",
      });
    }
    yield* followOne(scope.thread.threadId, taskId).pipe(Effect.forkIn(followers));
    return { taskId };
  });

  const delegateOnce = Effect.fnUntraced(function* (
    scope: ThreadScope,
    input: Parameters<RemoteDelegation["Service"]["delegate"]>[1],
    key: string,
    commandId: CommandId,
  ) {
    const parent = yield* threads
      .getThreadRecords(scope.thread.threadId, ["runs"], {
        runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES,
      })
      .pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line meshrouter/require-error-cause -- MCP wire failure with no cause field; any failed read is reported as thread not found
            new OrchestratorMcpFailure({
              code: "thread_not_found",
              message: "The calling thread was not found.",
            }),
        ),
      );
    const parentRun = parent.runs
      .filter(ThreadManagement.isActiveRun)
      .toSorted((left, right) => right.ordinal - left.ordinal)[0];
    if (
      parentRun === undefined ||
      parentRun.rootNodeId === null ||
      parentRun.providerInstanceId !== scope.thread.providerInstanceId
    ) {
      return yield* new OrchestratorMcpFailure({
        code: "parent_not_active",
        message: "Delegated tasks require an active run owned by this MCP provider session.",
      });
    }
    const askingRun = { id: parentRun.id, rootNodeId: parentRun.rootNodeId };
    const { target } = input;
    // A recorded request belongs to this parent even while the other computer is offline.
    // Looking it up must never send another launch through a replaced link.
    if (yield* threads.hasReceipt(commandId)) {
      const taskId = IdAllocator.derive.delegatedTaskNode({ commandId });
      const { task } = yield* readTask(scope.thread.threadId, taskId).pipe(
        Effect.mapError(() => recordedTaskUnavailable),
      );
      if (task?.remoteChild?.environmentId !== target.environmentId) return yield* requestIdUsed;
      return { taskId };
    }
    // An earlier ask may have started the helper there, so the same launch is sent again, which
    // finds it, and nothing that changed since can refuse it as never started.
    const unconfirmed = yield* launchIntents.get(commandId);
    if (unconfirmed !== undefined) {
      if (unconfirmed.environmentId !== target.environmentId) return yield* requestIdUsed;
      yield* holdPlace(commandId, scope.thread.threadId).pipe(Effect.asVoid);
      return yield* launchAndRecord(scope, askingRun, key, unconfirmed, true);
    }
    const checkBy = (yield* Clock.currentTimeMillis) + CHECK_TIMEOUT_MS;
    /** Every question asked before the launch shares one limit. */
    const inTime = <A>(asked: Effect.Effect<A, OrchestratorMcpFailure>) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        asked.pipe(
          Effect.timeoutOrElse({
            duration: Duration.millis(Math.max(0, checkBy - now)),
            orElse: () => Effect.fail(checkTimedOut),
          }),
        ),
      );
    // The provider and model inherit as they do for a task here. Another
    // provider there has no model to inherit, so the caller names one.
    const inherited = parent.thread.modelSelection;
    const [projectResult, capabilities] = yield* inTime(
      Effect.all(
        [
          resolveRemoteProject(
            scope,
            target.environmentId,
            parent.thread.projectId,
            target.projectId,
          ).pipe(Effect.result),
          forwarding.call(scope, RemoteCapabilitiesTool, target.environmentId, {}),
        ],
        { concurrency: 2 },
      ),
    );
    if (Result.isFailure(projectResult) && projectResult.failure.code === "orchestration_error") {
      return yield* projectResult.failure;
    }
    const project = Result.isSuccess(projectResult) ? projectResult.success : projectResult.failure;
    const account = yield* resolveRemoteInstance(capabilities.providers, {
      driverKind: target.driverKind,
      providerInstanceId: target.providerInstanceId,
      inheritedInstanceId: inherited.instanceId,
    }).pipe(Effect.result);
    const problems: Array<string> = [];
    let baseCommit: string | undefined;
    if (typeof project !== "string") {
      problems.push(`Project: ${project.message}`);
    } else {
      const checkProject = (named: { readonly providerInstanceId?: ProviderInstanceId }) =>
        forwarding.call(
          scope,
          ProjectToolkit.tools.mesh_delegated_project_check,
          target.environmentId,
          { projectId: project, ...named, worktree: input.isolation === "worktree" },
        );
      const checked = yield* checkProject(
        Result.isSuccess(account) ? { providerInstanceId: account.success } : {},
      ).pipe(
        // Its launch still refuses an account that is off for the project.
        Effect.catchIf(refusesCheckedAccount, () => checkProject({})),
        Effect.catchIf(lacksProjectCheck, () => Effect.succeed(null)),
        inTime,
      );
      if (checked === null) {
        problems.push(legacyPreflightWarning + " Update the linked computer.");
      } else {
        problems.push(...checked.problems);
        baseCommit = checked.baseCommit;
        const local = Option.getOrUndefined(
          yield* projects
            .getById(parent.thread.projectId)
            .pipe(Effect.orElseSucceed(() => Option.none())),
        );
        const localIdentity =
          local === undefined
            ? null
            : yield* repositoryIdentities
                .resolve(local.workspaceRoot)
                .pipe(Effect.orElseSucceed(() => null));
        // Only a branch that comes back needs the same repository; other work may name any project there.
        if (
          input.isolation === "worktree" &&
          checked.problems.length === 0 &&
          localIdentity !== null &&
          checked.repositoryKey !== localIdentity.canonicalKey
        ) {
          problems.push("The linked project does not match the lead project’s repository.");
        }
        if (
          checked.baseCommit !== undefined &&
          (local === undefined ||
            !(yield* git.hasLocalCommit(local.workspaceRoot, checked.baseCommit)))
        ) {
          problems.push(
            "The lead repository is missing the linked worktree’s base commit. Fetch that branch on the lead computer before delegating.",
          );
        }
        if (
          input.isolation === "worktree" &&
          checked.problems.length === 0 &&
          checked.baseCommit === undefined
        )
          problems.push(
            "The linked computer did not report the base commit. Update it before delegating.",
          );
      }
      if (!capabilities.features.threadManagement)
        problems.push("The peer does not offer its thread management tools.");
    }
    if (Result.isFailure(account)) problems.push(`Account: ${account.failure.message}`);
    else {
      const provider = capabilities.providers.find(
        (candidate) => candidate.providerInstanceId === account.success,
      );
      if (provider !== undefined && !provider.canRunChildTask) {
        problems.push(
          `Account ${provider.providerInstanceId} or its tools are unavailable: ${provider.constraints.join(" ")}`,
        );
      }
      const selectedModel =
        target.model ?? (account.success === inherited.instanceId ? inherited.model : undefined);
      if (
        provider !== undefined &&
        selectedModel !== undefined &&
        !provider.models.some(({ id }) => id === selectedModel)
      ) {
        const matching = provider.omittedModels
          ? (yield* inTime(
              forwarding.call(scope, RemoteCapabilitiesTool, target.environmentId, {
                search: selectedModel,
              }),
            )).providers.find((candidate) => candidate.providerInstanceId === account.success)
              ?.models
          : undefined;
        if (!matching?.some(({ id }) => id === selectedModel)) {
          problems.push(`Model ${selectedModel} is unavailable on the selected linked account.`);
        }
      }
    }
    if (problems.length > 0 || typeof project !== "string" || Result.isFailure(account)) {
      return yield* new OrchestratorMcpFailure({
        code:
          typeof project === "string" && Result.isFailure(account) && problems.length === 1
            ? account.failure.code
            : "invalid_request",
        message: `Nothing was started on the linked computer. ${problems.join(" ")}`,
      });
    }
    const projectId = project;
    const instanceId = account.success;
    const model =
      target.model ?? (instanceId === inherited.instanceId ? inherited.model : undefined);
    if (model === undefined) {
      return yield* new OrchestratorMcpFailure({
        code: "target_required",
        message: "Pass target.model from orchestrator_capabilities with this environmentId.",
      });
    }
    const inheritedOptions =
      instanceId === inherited.instanceId && model === inherited.model
        ? // Unset here stays unset there, where omitted options mean the ones saved there.
          (inherited.options ?? [])
        : undefined;
    // Only full access may pick an agent's own mode there, and the other side cannot see
    // that this thread already runs in one. Below that the task starts in the agent's default.
    const options =
      target.options ??
      (inheritedOptions === undefined ||
      (parent.thread.runtimeMode === "full-access" &&
        (yield* links.get(target.environmentId).pipe(
          Effect.map((link) => Option.getOrUndefined(link)?.access === "full-access"),
          Effect.orElseSucceed(() => false),
        )))
        ? inheritedOptions
        : withoutAgentModePicks(
            inheritedOptions,
            providerOptionDescriptors(
              (yield* providerRegistry.getProviders).find(
                (provider) => provider.instanceId === instanceId,
              ),
            ),
          ));
    // Modes asked for are checked against this thread. Omitted ones are left
    // to the other side, which inherits this thread's modes capped by the
    // link's access, so a narrower link still takes the task.
    const runtimeMode =
      input.runtimeMode === undefined || input.runtimeMode === "inherit"
        ? undefined
        : yield* resolveRuntimeMode(parent.thread.runtimeMode, input.runtimeMode);
    const interactionMode =
      input.interactionMode === undefined || input.interactionMode === "inherit"
        ? undefined
        : yield* resolveInteractionMode(parent.thread.interactionMode, input.interactionMode);
    const task = taskPrompt(input);
    const title = input.title ?? parent.thread.title;
    // The helper starts there before its task is recorded here, so its place is held first.
    yield* holdPlace(commandId, scope.thread.threadId).pipe(Effect.asVoid);
    const intent: LaunchIntent = {
      commandId,
      environmentId: target.environmentId,
      scope: {
        environmentId: scope.environmentId,
        requestNamespace: scope.requestNamespace,
        thread: scope.thread,
        capabilities: [...scope.capabilities],
        issuedAt: scope.issuedAt,
      },
      launch: {
        projectId,
        title,
        modelSelection: { instanceId, model, ...(options === undefined ? {} : { options }) },
        ...(runtimeMode === undefined ? {} : { runtimeMode }),
        ...(interactionMode === undefined ? {} : { interactionMode }),
        ...(input.sessionType === undefined ? {} : { sessionType: input.sessionType }),
        // The check fetched it. Fetching again here could move the base beyond the commit the lead checked.
        // Shared is explicit so the peer's own new-thread default (possibly worktree) does not apply.
        workspaceStrategy:
          input.isolation === "worktree"
            ? { type: "worktree" as const, baseRef: baseCommit, startFromOrigin: false }
            : { type: "root" as const },
        message: task,
        clientRequestId: `delegate:${scope.thread.threadId}:${key}`,
        // The thread there shows it is this thread's subagent, with a way back.
        delegatedFrom: {
          environmentId: hereId,
          threadId: parent.thread.id,
          title: parent.thread.title,
        },
      },
      task,
      ...(input.checks === undefined ? {} : { checks: input.checks }),
      ...(input.title === undefined ? {} : { title: input.title }),
      completionWake: input.mode === "wait" ? "settled_only" : "always",
      ...(input.isolation === "worktree" ? { returnWorktree: true as const } : {}),
    };
    yield* launchIntents.save(intent).pipe(
      Effect.mapError(
        () =>
          // oxlint-disable-next-line meshrouter/require-error-cause -- MCP wire failure with no cause field
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: "Nothing was started: the task could not be saved.",
          }),
      ),
    );
    return yield* launchAndRecord(scope, askingRun, key, intent, false);
  }, Effect.scoped);

  const delegate: RemoteDelegation["Service"]["delegate"] = Effect.fn("RemoteDelegation.delegate")(
    function* (scope, input) {
      // One key for the launch there and the record here, so a retry finds both.
      // Both are scoped to the provider session, as every key a caller passes is:
      // the forwarder scopes the launch's, and the record's names it.
      const key = input.clientRequestId ?? (yield* random.uuidV4());
      const commandId = CommandId.make(
        `command:mcp:${encodeURIComponent(scope.requestNamespace)}:remote-delegate:${encodeURIComponent(key)}`,
      );
      return yield* launchLocks.withLock(commandId, delegateOnce(scope, input, key, commandId));
    },
  );

  const sending: RemoteDelegation["Service"]["sending"] = Effect.fn("RemoteDelegation.sending")(
    function* (scope, environmentId, threadId, send) {
      if (scope.thread === undefined) return yield* send;
      const parentThreadId = scope.thread.threadId;
      const { subagents } = yield* threads
        .getThreadRecords(parentThreadId, ["subagents"])
        .pipe(Effect.mapError(() => placesUnavailable));
      const tasks = subagents.filter(
        ({ remoteChild }) =>
          remoteChild?.environmentId === environmentId && remoteChild.threadId === threadId,
      );
      // An open task already holds the helper's place.
      if (tasks.length === 0 || tasks.some(({ result }) => result === null)) return yield* send;
      return yield* holdPlace(`send:${environmentId}/${threadId}`, parentThreadId).pipe(
        Effect.andThen(send),
        Effect.scoped,
      );
    },
  );

  const followUp: RemoteDelegation["Service"]["followUp"] = Effect.fn("RemoteDelegation.followUp")(
    function* (scope, environmentId, request, sent) {
      // A steer joins a run that is already some task's, or no one's.
      if (scope.thread === undefined || (sent.delivery !== "started" && sent.delivery !== "queued"))
        return sent;
      const parentThreadId = scope.thread.threadId;
      const parent = yield* threads
        .getThreadRecords(parentThreadId, ["runs", "subagents"], {
          runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES,
          includeLatestExecutedRun: true,
        })
        .pipe(Effect.orElseSucceed(() => undefined));
      const isThere = (task: OrchestrationV2Subagent) =>
        task.remoteChild?.environmentId === environmentId &&
        task.remoteChild.threadId === sent.threadId;
      const finished = parent?.subagents.find((task) => isThere(task) && task.result !== null);
      // Bound as a follow-up here is: a background caller's foreground run may have ended.
      const parentRun = parent === undefined ? null : followUpOwnerRun(parent.runs);
      if (
        finished?.remoteChild === undefined ||
        finished.model === null ||
        parentRun === null ||
        parentRun.rootNodeId === null
      )
        return sent;
      // The message id there is the send's, so a retry that reached the same send records once.
      const commandId = CommandId.make(
        `command:remote-followup:${encodeURIComponent(parentThreadId)}:${encodeURIComponent(environmentId)}:${encodeURIComponent(sent.messageId)}`,
      );
      const recorded = yield* threads
        .dispatch({
          type: "delegated_task.remote.request",
          commandId,
          parentThreadId,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId,
          task: request.message,
          ...(finished.checks === undefined ? {} : { checks: finished.checks }),
          ...(finished.title === null ? {} : { title: finished.title }),
          driver: finished.driver,
          modelSelection: { instanceId: finished.providerInstanceId, model: finished.model },
          remoteChild: {
            environmentId,
            threadId: sent.threadId,
            label: finished.remoteChild.label,
            ...(finished.remoteChild.preflightSkipped ? { preflightSkipped: true as const } : {}),
            ...(finished.remoteChild.returnWorktree === true
              ? { returnWorktree: true as const }
              : {}),
            runId: sent.runId,
          },
          completionWake: "always",
          ...(sent.delivery === "queued" ? { queued: true } : {}),
        })
        .pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("remote-delegation.followup-record-failed", {
              parentThreadId,
              cause,
            }),
          ),
          Effect.mapError(
            () =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message:
                  request.clientRequestId === undefined
                    ? "The message was sent, but its task was not recorded; read the thread for its answer instead of sending it again."
                    : "The message was sent, but its task was not recorded; send it again with the same clientRequestId to record it.",
              }),
          ),
        );
      const taskEvent = recorded.storedEvents.find(
        (stored) => stored.event.type === "subagent.updated",
      );
      const taskId =
        taskEvent?.event.type === "subagent.updated"
          ? taskEvent.event.payload.id
          : // A replayed request recorded the task the first time.
            yield* threads.getThreadRecords(parentThreadId, ["subagents"]).pipe(
              Effect.map(
                ({ subagents }) =>
                  subagents.find((task) => isThere(task) && task.remoteChild?.runId === sent.runId)
                    ?.id,
              ),
              Effect.orElseSucceed(() => undefined),
            );
      if (taskId === undefined) return sent;
      yield* followOne(parentThreadId, taskId).pipe(Effect.forkIn(followers));
      return { ...sent, taskId };
    },
  );

  /**
   * Completes `task` here with its thread there's final state. Each attempt is its own
   * command, so a failed one never blocks the next; a report refused because the task already
   * has its result (a cancel, a Stop or an earlier report) is done. `stoppedThere` records that
   * nothing is left to stop there, even on a task that already has its result.
   */
  const complete = Effect.fn("RemoteDelegation.complete")(function* (
    parentThreadId: ThreadId,
    taskId: NodeId,
    status: "completed" | "failed" | "cancelled" | "interrupted",
    result: string,
    stoppedThere: "ran-out" | "stopped" | undefined,
    stopCount?: number,
    answer?: {
      readonly runId: RunId;
      readonly executedModel: string | undefined;
    },
  ) {
    const attempt = yield* random.uuidV4();
    yield* threads
      .dispatch({
        type: "delegated_task.remote.complete",
        commandId: CommandId.make(`command:remote-task-complete:${taskId}:${attempt}`),
        parentThreadId,
        taskId,
        status,
        result,
        ...(stoppedThere === undefined ? {} : { stoppedThere }),
        ...(stopCount === undefined ? {} : { stopCount }),
        ...(answer === undefined ? {} : { remoteResultRunId: answer.runId }),
        ...(answer?.executedModel === undefined ? {} : { executedModel: answer.executedModel }),
      })
      .pipe(
        Effect.catch((error) =>
          readTask(parentThreadId, taskId).pipe(
            Effect.flatMap(({ task }) => (task?.result != null ? Effect.void : Effect.fail(error))),
          ),
        ),
      );
  });

  /**
   * How this environment reaches a task's thread there: as the parent
   * thread, under one namespace per parent, so a stop sent again after a
   * restart or a dropped route is recorded there once.
   */
  const followScope = (
    parent: { readonly threadId: ThreadId; readonly providerInstanceId: ProviderInstanceId },
    remote: OrchestrationV2RemoteTaskChild,
  ): ThreadScope => ({
    environmentId: hereId,
    requestNamespace: `remote-task:${parent.threadId}`,
    thread: {
      threadId: parent.threadId,
      providerSessionId: `remote-task:${remote.threadId}`,
      providerInstanceId: parent.providerInstanceId,
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 0,
  });

  /**
   * Stops the task's own thread there as its Stop button does: its running turn, queued
   * messages, pull request watches and delegated tasks. `key` names the stop (the follower
   * sends one, each cancel its own), and each is recorded there once however often it is sent.
   */
  const stopThere = (
    scope: ThreadScope,
    remote: OrchestrationV2RemoteTaskChild,
    key: string,
    reason?: string,
  ) =>
    forwarding
      .interruptThread(scope, remote.environmentId, {
        threadId: remote.threadId,
        stop: true,
        ...(reason === undefined ? {} : { reason }),
        clientRequestId: `${key}:${remote.threadId}`,
      })
      .pipe(Effect.asVoid);

  /**
   * Stops the task there. A follow-up whose run there is still queued shares the thread with
   * other runs, so only that run is cancelled, as is one too old to be listed that is not the
   * thread's active run; anything else is stopped as `stopThere` does.
   * A run whose status cannot be read fails the stop rather than stopping the whole thread.
   */
  const stopTaskThere = (
    scope: ThreadScope,
    remote: OrchestrationV2RemoteTaskChild,
    key: string,
    reason?: string,
  ) => {
    const runId = remote.runId;
    if (runId === undefined) return stopThere(scope, remote, key, reason);
    return forwarding
      .readThread(scope, remote.environmentId, {
        threadId: remote.threadId,
        limit: 1,
        runLimit: 50,
      })
      .pipe(
        Effect.map(
          (read) =>
            read.recentRuns.find((run) => run.runId === runId)?.status === "queued" ||
            (read.thread.activeRunId !== runId &&
              !read.recentRuns.some((run) => run.runId === runId)),
        ),
        Effect.flatMap((runScoped) =>
          runScoped
            ? forwarding
                .interruptThread(scope, remote.environmentId, {
                  threadId: remote.threadId,
                  runId,
                  ...(reason === undefined ? {} : { reason }),
                  clientRequestId: `${key}:${remote.threadId}`,
                })
                .pipe(Effect.asVoid)
            : stopThere(scope, remote, key, reason),
        ),
      );
  };

  /**
   * Finds the last reply and error of `runId` on the task's thread there, newest page first.
   * Items are stored in run order, so the read ends at the result or at an earlier run's item.
   */
  const findNewestFirst = Effect.fnUntraced(function* (
    scope: ThreadScope,
    remote: OrchestrationV2RemoteTaskChild,
    runId: RunId | null,
    failed: boolean,
  ) {
    let reply: OrchestratorMcpThreadTimelineItem | undefined;
    let error: OrchestratorMcpThreadTimelineItem | undefined;
    let run: OrchestratorMcpThreadRun | undefined;
    let olderRuns: ReadonlySet<RunId> = new Set();
    let seen = false;
    let oldest: OrchestratorMcpThreadTimelineItem | undefined;
    let beforePosition = Number.MAX_SAFE_INTEGER;
    while (true) {
      const read = yield* forwarding.readThread(scope, remote.environmentId, {
        threadId: remote.threadId,
        view: failed ? "activity" : "messages",
        limit: 100,
        beforePosition,
        // Only the newest page is likely to hold the result; a later one is read for its ids.
        ...(oldest === undefined
          ? { runLimit: 50, maxCharsPerItem: 20_000 }
          : { maxCharsPerItem: 1 }),
      });
      // Pages overlap by one item. Without it, a late item of an older run moved the positions.
      if (oldest !== undefined && !read.items.some((item) => item.itemId === oldest?.itemId)) {
        reply = undefined;
        seen = false;
        oldest = undefined;
        beforePosition = Number.MAX_SAFE_INTEGER;
        continue;
      }
      // Nothing is newer than the newest page, so this peer ignored the cursor and read forward.
      if (beforePosition === Number.MAX_SAFE_INTEGER && read.hasMore) return undefined;
      const current = read.recentRuns.find((candidate) => candidate.runId === runId);
      if (current !== undefined) {
        run = current;
        olderRuns = new Set(
          read.recentRuns
            .filter((candidate) => candidate.ordinal < current.ordinal)
            .map((candidate) => candidate.runId),
        );
      }
      const own = read.items.filter((item) => runId === null || item.runId === runId);
      reply ??= own.findLast((item) => item.type === "assistant_message");
      if (failed) error = own.findLast((item) => item.type === "error");
      if ((failed ? error : reply) !== undefined) break;
      // A steer can wait among another run's items, so a user message marks no boundary.
      const placed = read.items.filter(
        (item) => item.runId !== null && item.type !== "user_message",
      );
      seen ||= placed.some((item) => item.runId === runId);
      if (placed.some((item) => item.runId !== null && olderRuns.has(item.runId))) break;
      if (runId !== null && seen && placed[0] !== undefined && placed[0].runId !== runId) break;
      oldest = read.items[0];
      if (oldest === undefined || read.earlierPosition == null) break;
      // An item too large to share a page with the next one is stepped over instead.
      if (oldest.position + 1 < beforePosition) beforePosition = oldest.position + 1;
      else {
        beforePosition = oldest.position;
        oldest = undefined;
      }
    }
    return { reply, error, run };
  });

  /** The same for a peer too old to page backwards: scans the thread from its start. */
  const findOldestFirst = Effect.fnUntraced(function* (
    scope: ThreadScope,
    remote: OrchestrationV2RemoteTaskChild,
    runId: RunId | null,
    failed: boolean,
    probeSuccess: boolean,
  ) {
    let reply: OrchestratorMcpThreadTimelineItem | undefined;
    let error: OrchestratorMcpThreadTimelineItem | undefined;
    // Linked peers read newest first without a cursor, so this scan runs forward. It starts
    // after position 0, the message that started the thread, which no run's reply can precede;
    // older peers refuse -1.
    let afterPosition = 0;
    let run: OrchestratorMcpThreadRun | undefined;
    let remainingItems = 0;
    let tailProbed = false;
    while (true) {
      const read = yield* forwarding.readThread(scope, remote.environmentId, {
        threadId: remote.threadId,
        view: failed ? "activity" : "messages",
        limit: 100,
        runLimit: 50,
        // Keep the first and expected final activity pages whole. A result on a
        // middle page then needs an extra text read after the scan.
        maxCharsPerItem: failed && remainingItems > 100 ? 1 : 20_000,
        afterPosition,
      });
      run ??= read.recentRuns.find((candidate) => candidate.runId === runId);
      reply =
        read.items.findLast(
          (item) => item.type === "assistant_message" && (runId === null || item.runId === runId),
        ) ?? reply;
      if (failed) {
        error =
          read.items.findLast(
            (item) => item.type === "error" && (runId === null || item.runId === runId),
          ) ?? error;
      }
      if (!read.hasMore || read.nextPosition === null) break;
      if (!failed && probeSuccess && !tailProbed) {
        tailProbed = true;
        const tailPosition = Math.floor((read.thread.itemCount - 1) / 100) * 100 - 1;
        if (tailPosition > read.nextPosition) {
          const tail = yield* forwarding.readThread(scope, remote.environmentId, {
            threadId: remote.threadId,
            view: "messages",
            limit: 100,
            maxCharsPerItem: 20_000,
            afterPosition: tailPosition,
          });
          const tailReply = tail.items.findLast(
            (item) => item.type === "assistant_message" && (runId === null || item.runId === runId),
          );
          if (!tail.hasMore && tailReply !== undefined) {
            reply = tailReply;
            break;
          }
        }
      }
      afterPosition = read.nextPosition;
      remainingItems = read.thread.itemCount - afterPosition - 1;
    }
    return { reply, error, run };
  });

  /**
   * The last reply `runId` gave on the task's thread there, which is its
   * result, read whole however long it is. A failed run prefers its error
   * from the activity view over an earlier reply, without taking another run's.
   * Led by a note when its provider reported running another model than it asked for.
   */
  const lastReply = Effect.fn("RemoteDelegation.lastReply")(function* (
    scope: ThreadScope,
    remote: OrchestrationV2RemoteTaskChild,
    runId: RunId | null,
    failed = false,
    probeSuccess = true,
  ) {
    const newestFirst = yield* findNewestFirst(scope, remote, runId, failed).pipe(
      Effect.catchIf(PeerForwarding.refusesBeforePosition, () => Effect.undefined),
    );
    const { run, error, ...found } =
      newestFirst ?? (yield* findOldestFirst(scope, remote, runId, failed, probeSuccess));
    const reply = error ?? found.reply;
    const executedModel = run?.executedModel ?? undefined;
    if (reply === undefined) return { text: undefined, executedModel };
    let text = reply.text ?? "";
    let textOffset = reply.textTruncated ? (reply.nextTextOffset ?? null) : null;
    while (textOffset !== null) {
      const rest = yield* forwarding.readThread(scope, remote.environmentId, {
        threadId: remote.threadId,
        itemId: reply.itemId,
        textOffset,
        maxCharsPerItem: 20_000,
        runLimit: 1,
      });
      const part = rest.items[0];
      if (part === undefined) break;
      text += part.text ?? "";
      textOffset = part.textTruncated ? (part.nextTextOffset ?? null) : null;
    }
    return {
      text: run === undefined ? text : withExecutedModelNote(text, run.model, run.executedModel),
      executedModel,
    };
  });

  /**
   * Why following a task can never succeed, if that is what `error` means.
   * The far side's message already says what was refused and what to do; a
   * link forgotten here only reads as a bad request, so it is named.
   */
  const finalReason = Effect.fn("RemoteDelegation.finalReason")(
    function* (parentThreadId: ThreadId, taskId: NodeId, error: OrchestratorMcpFailure) {
      if (isFinal(error)) return error.message;
      if (error.code !== "invalid_request") return undefined;
      const { task } = yield* readTask(parentThreadId, taskId);
      const environmentId = task?.remoteChild?.environmentId;
      if (environmentId === undefined) return error.message;
      const link = yield* links.get(environmentId);
      return Option.isSome(link) ? undefined : error.message;
    },
    Effect.orElseSucceed(() => undefined),
  );

  /** A task's thread there that ended without a reply. */
  const noReply = "(The thread in the linked environment ended without a reply.)";

  const syncQuestions = Effect.fn("RemoteDelegation.syncQuestions")(function* (
    parentThreadId: ThreadId,
    taskId: NodeId,
    known: Set<RuntimeRequestId>,
    pending: readonly RuntimeRequestId[],
  ) {
    const prefix = remoteQuestionPrefix(taskId);
    for (const id of known) {
      if (pending.includes(id)) continue;
      const messageId = MessageId.make(`message:${prefix}${id}`);
      const { runs } = yield* threads.getThreadRecords(parentThreadId, ["runs"], {
        runForMessageId: messageId,
      });
      const queued = runs.find((run) => run.status === "queued" && run.userMessageId === messageId);
      if (queued) {
        yield* threads.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`cancel:${prefix}${id}`),
          threadId: parentThreadId,
          runId: queued.id,
        });
      }
      known.delete(id);
    }
    if (!pending.some((id) => !known.has(id))) return;
    const { thread, task } = yield* readTask(parentThreadId, taskId);
    const remote = task?.remoteChild;
    if (remote === undefined || task?.result !== null) return;
    for (const id of pending) {
      if (known.has(id)) continue;
      if (thread.archivedAt !== null || thread.deletedAt !== null) {
        known.add(id);
        continue;
      }
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:${prefix}${id}`),
        threadId: parentThreadId,
        messageId: MessageId.make(`message:${prefix}${id}`),
        text: remoteQuestionNotice(taskId, remote.environmentId, remote.threadId, id),
        notification: {
          source: { kind: "delegated_task", taskIds: [taskId] },
          ...(task.runId === null ? {} : { sourceRunId: task.runId }),
          outcome: "updated",
          summary: "Delegated task has a question",
          threads: [
            {
              environmentId: remote.environmentId,
              threadId: remote.threadId,
              ...(remote.title === undefined ? {} : { title: remote.title }),
            },
          ],
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
      known.add(id);
    }
  });

  /**
   * Waits for the task's run there to end, completes the task here, and stops it there if it
   * ended here first. A revoked, expired or forgotten link, or a thread or run gone there,
   * fails the task with nothing left to stop; repeated defects here fail it too. Anything else
   * (the other machine asleep, a dropped route) is retried with back-off, and so is completing.
   */
  const follow = (
    parentThreadId: ThreadId,
    taskId: NodeId,
    questions: Set<RuntimeRequestId>,
  ): Effect.Effect<void> =>
    Effect.suspend(() => {
      let defects = 0;
      const noDefect = Effect.sync(() => {
        defects = 0;
      });
      return followOnce(parentThreadId, taskId, questions).pipe(
        Effect.tap(noDefect),
        // `false` means it is still running there: follow again straight away.
        Effect.repeat({ while: (done) => !done }),
        Effect.catchTags({
          OrchestratorMcpFailure: Effect.fn("RemoteDelegation.followFailed")(function* (error) {
            const { task } = yield* readTask(parentThreadId, taskId);
            const remote = task?.remoteChild;
            if (
              task?.result === null &&
              remote?.returnWorktree === true &&
              Option.isNone(yield* links.get(remote.environmentId))
            ) {
              recoveryNotices.set(
                taskId,
                `The linked computer was removed. Restore the link to resume following. ${worktreeRecovery(remote)}`,
              );
              return yield* error;
            }
            const reason = yield* finalReason(parentThreadId, taskId, error);
            if (reason === undefined) return yield* error;
            yield* complete(
              parentThreadId,
              taskId,
              "failed",
              remote?.returnWorktree === true
                ? `The linked task could not be followed. ${worktreeRecovery(remote)}`
                : reason,
              "stopped",
              remote?.stopCount,
            );
          }),
        }),
        Effect.tapError(() => noDefect),
        Effect.tapDefect(() =>
          Effect.sync(() => {
            defects += 1;
          }),
        ),
        failOnDefect,
        Effect.retry({ schedule: followRetry, while: () => defects < FOLLOW_MAX_DEFECTS }),
        Effect.catch(
          Effect.fn("RemoteDelegation.followGaveUp")(
            function* () {
              const { task } = yield* readTask(parentThreadId, taskId);
              const remote = task?.remoteChild;
              // A task with its result keeps it; completing it again would owe another stop there.
              if (remote === undefined || task?.result !== null) return;
              const result = `Following the thread ${remote.threadId} in ${remote.label} failed repeatedly, so it may still run there (task_cancel stops it).`;
              yield* complete(parentThreadId, taskId, "failed", result, undefined);
            },
            failOnDefect,
            Effect.retry(followRetry),
          ),
        ),
        Effect.andThen(() =>
          syncQuestions(parentThreadId, taskId, questions, []).pipe(
            failOnDefect,
            Effect.retry(followRetry),
          ),
        ),
        Effect.ignoreCause({ log: true }),
      );
    });

  const returnWorktree = Effect.fn("RemoteDelegation.returnWorktree")(function* (
    scope: ThreadScope,
    remote: OrchestrationV2RemoteTaskChild,
    projectId: ProjectId,
    taskId: NodeId,
  ) {
    const packed = yield* forwarding.call(
      scope,
      ProjectToolkit.tools.mesh_delegated_worktree_export,
      remote.environmentId,
      {
        threadId: remote.threadId,
      },
    );
    const result = yield* Effect.gen(function* () {
      if (packed.bundle.byteLength > MAX_DELEGATED_BUNDLE_BYTES) {
        return `The worktree bundle exceeds the 4 MiB transfer limit. ${worktreeRecovery(remote)}`;
      }
      const project = Option.getOrUndefined(yield* projects.getById(projectId));
      if (project === undefined)
        return "Branch could not be returned: the parent project was not found.";
      const directory = yield* fs.makeTempDirectoryScoped({
        prefix: "meshrouter-delegated-import-",
      });
      const bundlePath = `${directory}/work.bundle`;
      yield* fs.writeFile(bundlePath, packed.bundle);
      const branch = `meshrouter/delegated/${canonicalJsonDigest(taskId)}`;
      if (!/^[0-9a-f-]{36}$/i.test(packed.handoffId))
        return "Branch could not be returned: invalid bundle identifier.";
      yield* git.apply({
        repoRoot: project.workspaceRoot,
        worktreePath: directory,
        handoffId: packed.handoffId,
        bundlePath,
        tip: packed.tip,
        snapshot: packed.snapshot,
        branch: null,
        branchOnly: branch,
      });
      recoveryNotices.delete(taskId);
      return `Returned branch: ${branch}.`;
    }).pipe(
      Effect.scoped,
      Effect.catch((error) => {
        if (error._tag === "HandoffMissingBaseError") {
          // The peer fetched a newer base at launch. Trying again cannot help, so the task ends with its reply.
          return Effect.succeed(
            `Branch could not be returned: the lead repository is missing the commit the helper started from. ${worktreeRecovery(remote)}`,
          );
        }
        return Effect.succeed(
          error._tag === "HandoffBranchDivergedError"
            ? `The return branch name is already in use. ${worktreeRecovery(remote)}`
            : `Branch could not be returned. ${worktreeRecovery(remote)}`,
        );
      }),
    );
    return result;
  });

  /**
   * One wait on the task's thread there; true once the task here is done.
   * A task completed here first (cancelled, or its parent stopped) is
   * stopped there, and done once that stop is recorded here.
   */
  const followOnce = Effect.fn("RemoteDelegation.followOnce")(function* (
    parentThreadId: ThreadId,
    taskId: NodeId,
    questions: Set<RuntimeRequestId>,
  ) {
    const sequence = yield* threads.getThreadEventSequence(parentThreadId);
    const { thread, task } = yield* readTask(parentThreadId, taskId);
    if (task?.remoteChild === undefined) return true;
    const remote = task.remoteChild;
    const scope = followScope(
      { threadId: parentThreadId, providerInstanceId: thread.providerInstanceId },
      remote,
    );
    // Ended here, maybe while this follower backed off from an unreachable
    // machine or before a restart: it still has to be stopped there. So
    // does one its parent here was stopped after, for what followed there.
    if (task.result !== null) {
      if (
        remote.stoppedThere === false ||
        ((task.status === "cancelled" || task.status === "interrupted") &&
          remote.stoppedThere !== true)
      ) {
        const count = remote.stopCount === undefined ? "stop" : `stop-${remote.stopCount}`;
        // Named for its run too: a follow-up task shares the thread there and counts its own stops.
        const key = remote.runId === undefined ? count : `${count}:${remote.runId}`;
        yield* stopTaskThere(scope, remote, key).pipe(
          // Its thread there now runs above what this side may touch, say
          // because the parent here was lowered since; no retry changes that.
          Effect.catchIf(isModeRefusal, (error) =>
            Effect.logWarning("A linked environment refused to stop a delegated task", {
              taskId,
              reason: error.message,
            }),
          ),
        );
        yield* complete(
          parentThreadId,
          taskId,
          terminalStatus(task.status),
          task.result,
          "stopped",
          remote.stopCount,
        );
        return yield* settled(parentThreadId, taskId);
      }
      return true;
    }
    const endedHere = threads
      .streamStoredEventsFrom({
        threadId: parentThreadId,
        afterSequence: sequence,
        eventType: "subagent.updated",
      })
      .pipe(
        Stream.filter(
          (stored) =>
            stored.event.type === "subagent.updated" &&
            stored.event.payload.id === taskId &&
            stored.event.payload.result !== null,
        ),
        Stream.runHead,
        Effect.flatMap((ended) =>
          Option.isSome(ended) ? Effect.succeed({ endedHere: true } as const) : Effect.never,
        ),
      );
    const pending = task.status === "pending";
    const waited = yield* forwarding
      .waitForThread(
        scope,
        remote.environmentId,
        {
          threadId: remote.threadId,
          ...(remote.runId === undefined ? {} : { runId: remote.runId }),
          // A queued run is looked at again soon to see it start.
          timeoutMs: pending ? PENDING_WAIT_MS : FOLLOW_WAIT_MS,
          // A thread there whose run ended may still be waiting on its own
          // tasks to wake it for the answer, which a task here waits for too.
          // An older peer ignores this and reports the run alone.
          untilDelegatedWorkSettled: true,
        },
        canonicalJsonDigest([...questions].toSorted()),
      )
      .pipe(
        // The peer bounds its wait, but a dropped connection can lose the reply.
        Effect.timeout(Duration.millis(FOLLOW_WAIT_MS + 15_000)),
        Effect.raceFirst(endedHere),
      );
    // The next look reads the result and stops it there.
    if ("endedHere" in waited) return false;
    if (waited.pendingQuestionRequestIds !== undefined) {
      yield* syncQuestions(parentThreadId, taskId, questions, waited.pendingQuestionRequestIds);
    }
    if (waited.timedOut || waited.pendingQuestionRequestIds !== undefined) {
      if (pending && waited.status !== "queued") {
        yield* threads
          .dispatch({
            type: "delegated_task.remote.start",
            commandId: CommandId.make(`command:remote-task-start:${taskId}`),
            parentThreadId,
            taskId,
          })
          .pipe(
            // A result or a cancel recorded meanwhile ended it here first.
            Effect.catch((error) =>
              readTask(parentThreadId, taskId).pipe(
                Effect.flatMap(({ task }) =>
                  task?.status !== "pending" ? Effect.void : Effect.fail(error),
                ),
              ),
            ),
          );
      }
      return false;
    }
    // A task recorded without its run waits on the thread's latest; a
    // thread there with none has nothing left to wait for.
    if (waited.runId === null) {
      const reply = yield* lastReply(scope, remote, null);
      yield* complete(
        parentThreadId,
        taskId,
        reply.text === undefined ? "failed" : "completed",
        reply.text ?? "The thread in the linked environment has no run to follow.",
        "ran-out",
      );
      return yield* settled(parentThreadId, taskId);
    }
    if (!isTerminal(waited.status)) return false;
    // A peer without `runScopedThreadWait` names the thread's latest answer, which may be another
    // open follow-up's run or its restart, and no run id here names a restart. While another task
    // shares the thread, this task's answer is then its own run's latest restart, the one waited on.
    const sharedThread =
      waited.resultRun !== undefined &&
      waited.resultRun.runId !== waited.runId &&
      (yield* threads.getThreadRecords(parentThreadId, ["subagents"]).pipe(
        Effect.map(({ subagents }) => {
          const recordedAt = subagents.find((task) => task.id === taskId)?.startedAt ?? null;
          return subagents.some(
            (other) =>
              other.id !== taskId &&
              other.remoteChild?.environmentId === remote.environmentId &&
              other.remoteChild.threadId === remote.threadId &&
              // One that settled before this was recorded ran before it there.
              (recordedAt === null ||
                other.completedAt === null ||
                DateTime.isGreaterThan(other.completedAt, recordedAt)),
          );
        }),
      )) &&
      // A lookup that fails is retried with the wait rather than read as an older peer.
      !(yield* links
        .resolve(remote.environmentId)
        .pipe(Effect.map((peer) => peer.capabilities.runScopedThreadWait === true)));
    const resultRun =
      waited.resultRun !== undefined && !sharedThread
        ? waited.resultRun
        : { runId: waited.runId, status: waited.status };
    // Promoting queued sends can give several tasks one answer. Serialize only that answer
    // through the first commit so late followers (including after restart) can reuse it.
    const { environmentId, threadId } = remote;
    const { runId, status } = resultRun;
    yield* resultLocks.withLock(
      canonicalJsonDigest([parentThreadId, environmentId, threadId, runId]),
      Effect.gen(function* () {
        const {
          subagents: [owner],
        } = yield* projections.getThreadRecords(parentThreadId, ["subagents"], {
          subagentRemoteResult: { environmentId, threadId, runId },
        });
        const reply =
          owner?.result != null
            ? { text: owner.result, executedModel: owner.executedModel }
            : remote.returnWorktree === true && status !== "completed"
              ? {
                  text: `The linked task ended with status ${terminalStatus(status)}.`,
                  executedModel: undefined,
                }
              : yield* lastReply(scope, remote, runId, status === "failed", status === "completed");
        const returned =
          remote.returnWorktree === true && status === "completed" && owner?.result == null
            ? yield* returnWorktree(scope, remote, thread.projectId, taskId).pipe(
                Effect.catchIf(
                  (error) => error.code !== "orchestration_error",
                  (error) =>
                    Effect.succeed(
                      error.message.includes("exceeds the 4 MiB transfer limit")
                        ? `The worktree bundle exceeds the 4 MiB transfer limit. ${worktreeRecovery(remote)}`
                        : `Branch could not be returned. ${worktreeRecovery(remote)}`,
                    ),
                ),
              )
            : remote.returnWorktree === true && status !== "completed"
              ? worktreeRecovery(remote)
              : undefined;
        const summary = [
          reply.text ?? noReply,
          returned,
          remote.preflightSkipped === true ? legacyPreflightWarning : undefined,
        ]
          .filter((part) => part !== undefined)
          .join("\n\n");
        yield* complete(
          parentThreadId,
          taskId,
          terminalStatus(status),
          summary,
          "ran-out",
          undefined,
          { runId, executedModel: reply.executedModel },
        );
      }),
    );
    return yield* settled(parentThreadId, taskId);
  });

  /**
   * Whether the task is done here after the follower reported its run ran
   * out there. A cancel or Stop that landed while the reply was read keeps
   * its result, and still owes a stop there for what may follow the run;
   * the next look sends it.
   */
  const settled = (parentThreadId: ThreadId, taskId: NodeId) =>
    readTask(parentThreadId, taskId).pipe(
      Effect.map(({ task }) => task?.remoteChild?.stoppedThere === true),
    );

  const following = new Map<
    NodeId,
    { again: boolean; readonly questions: Set<RuntimeRequestId> }
  >();

  /**
   * `follow`, at most once per task. Asked again while it runs, say by a
   * Stop here on a task that already has its result, it looks once more
   * before it ends, so that stop is not missed.
   */
  const followOne = (
    parentThreadId: ThreadId,
    taskId: NodeId,
    questions = new Set<RuntimeRequestId>(),
  ) =>
    Effect.suspend(() => {
      const running = following.get(taskId);
      if (running !== undefined) {
        for (const id of questions) running.questions.add(id);
        running.again = true;
        return Effect.void;
      }
      const state = { again: false, questions: new Set(questions) };
      following.set(taskId, state);
      return follow(parentThreadId, taskId, state.questions).pipe(
        // Checked and released in one step, so a request between them is never lost.
        Effect.repeat({
          while: () => {
            if (state.again) {
              state.again = false;
              return true;
            }
            following.delete(taskId);
            recoveryNotices.delete(taskId);
            return false;
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            if (following.get(taskId) === state) following.delete(taskId);
          }),
        ),
      );
    });

  const cancel: RemoteDelegation["Service"]["cancel"] = Effect.fn("RemoteDelegation.cancel")(
    function* (scope, task, input) {
      const remote = task.remoteChild;
      if (remote === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "task_not_found",
          message: `Delegated task ${task.id} is not remote.`,
        });
      }
      const { reason } = input;
      const there = followScope(scope.thread, remote);
      // A later cancel stops what started there since; a retry of this one, nothing new.
      const key = `cancel:${encodeURIComponent(scope.requestNamespace)}:${
        input.clientRequestId ?? (yield* random.uuidV4())
      }`;
      if (task.result !== null) {
        // Best effort: the result stands whether or not the stop gets there.
        yield* stopThere(there, remote, key, reason).pipe(
          Effect.timeout(LINKED_JOB_STOP_TIMEOUT),
          Effect.andThen(
            complete(
              task.threadId,
              task.id,
              terminalStatus(task.status),
              task.result,
              "stopped",
              remote.stopCount,
            ),
          ),
          Effect.ignoreCause({ log: true }),
        );
        return {
          taskId: task.id,
          status:
            task.status === "completed" || task.status === "failed" || task.status === "interrupted"
              ? task.status
              : "cancelled",
        } satisfies OrchestratorMcpTaskCancelResult;
      }
      // A link that is gone or a machine that is down still cancels the task
      // here; its follower keeps trying to stop it there, across restarts.
      const unstopped = yield* stopTaskThere(there, remote, key, reason).pipe(
        Effect.timeout(LINKED_JOB_STOP_TIMEOUT),
        Effect.as(undefined),
        Effect.orElseSucceed(() => "The linked computer did not confirm the stop."),
      );
      const cancellation = reason === undefined ? "Cancelled." : `Cancelled: ${reason}`;
      const cancelled =
        remote.returnWorktree === true
          ? `${cancellation} ${worktreeRecovery(remote)}`
          : cancellation;
      yield* complete(
        task.threadId,
        task.id,
        "cancelled",
        unstopped === undefined
          ? cancelled
          : `${cancelled} It could not be stopped in ${remote.label} and may still run there: ${unstopped}`,
        unstopped === undefined ? "stopped" : undefined,
        remote.stopCount,
      ).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("remote-delegation.cancel-record-failed", { taskId: task.id, cause }),
        ),
        Effect.mapError(
          () =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "Unable to record the cancellation.",
            }),
        ),
      );
      return {
        taskId: task.id,
        status: "cancel_requested",
      } satisfies OrchestratorMcpTaskCancelResult;
    },
  );

  const runStatus = Effect.fn("RemoteDelegation.runStatus")(
    function* (scope: ThreadScope, task: OrchestrationV2Subagent) {
      const remote = task.remoteChild;
      if (remote === undefined) return null;
      if (remote.returnWorktree === true && Option.isNone(yield* links.get(remote.environmentId))) {
        return {
          problem:
            recoveryNotices.get(task.id) ??
            `The linked computer was removed. ${worktreeRecovery(remote)}`,
        };
      }
      const read = yield* forwarding.readThread(
        followScope(scope.thread, remote),
        remote.environmentId,
        { threadId: remote.threadId, limit: 1, runLimit: 50 },
      );
      if (remote.runId === undefined)
        return remote.preflightSkipped ? { problem: legacyPreflightWarning } : null;
      return read.recentRuns.find((run) => run.runId === remote.runId)?.status ?? null;
    },
    Effect.timeout(STATUS_TIMEOUT),
    Effect.catch((error) =>
      Effect.succeed({
        problem:
          error._tag === "TimeoutError" ||
          (error._tag === "OrchestratorMcpFailure" && PeerMcpClient.couldNotReach(error))
            ? "The linked computer may be offline. The task may still be running. Check task_status when it reconnects before you retry."
            : `The linked computer did not give the task's status: ${error.message} The task may still be running there.`,
      }),
    ),
  );

  /**
   * A crash can end a launch before its task was recorded. Ask that computer for the helper
   * again, under the same request id, and record and follow it.
   */
  const recoverOnce = Effect.fnUntraced(function* (commandId: CommandId) {
    if (yield* threads.hasReceipt(commandId)) return yield* launchIntents.remove(commandId);
    // A foreground retry may have settled or replaced this intent while recovery waited.
    const intent = yield* launchIntents.get(commandId);
    if (!intent) return;
    const parentThreadId = intent.scope.thread.threadId;
    const scope: ThreadScope = {
      ...intent.scope,
      capabilities: new Set(intent.scope.capabilities as Array<McpInvocationContext.McpCapability>),
      client: undefined,
    };
    // A refusal will not change; anything else is asked again.
    const refused = (error: unknown) =>
      isOrchestratorMcpFailure(error)
        ? launchRefused(intent.environmentId, error)
        : Effect.succeed(false);
    yield* Effect.gen(function* () {
      // Places free up again, so a full job is asked again. A used-up token budget stays used up.
      const budgetSpent = yield* holdRawPlace(commandId, parentThreadId).pipe(
        Effect.as(false),
        Effect.catchIf(isSpentBudget, () => Effect.succeed(true)),
      );
      // That computer may already run the helper, and only asking again tells which thread it is.
      const launched = yield* launchThere(scope, intent, LAUNCH_AGAIN_TIMEOUT);
      const remoteChild = yield* remoteChildOf(intent, launched);
      const stop = stopThere(followScope(scope.thread, remoteChild), remoteChild, "stop").pipe(
        Effect.andThen(launchIntents.remove(commandId)),
      );
      if (budgetSpent) return yield* stop;
      const { runs } = yield* threads.getThreadRecords(parentThreadId, ["runs"], {
        runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES,
        includeLatestExecutedRun: true,
      });
      const parentRun = followUpOwnerRun(runs);
      if (parentRun === null || parentRun.rootNodeId === null) return yield* stop;
      const recorded = yield* recordTask(
        intent,
        { id: parentRun.id, rootNodeId: parentRun.rootNodeId },
        launched,
        remoteChild,
        true,
      ).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("remote-delegation.recovery-refused", { parentThreadId, cause }),
        ),
        Effect.option,
      );
      // Refused, as after a Stop of the parent: nothing would ever follow the helper.
      if (Option.isNone(recorded)) return yield* stop;
      yield* launchIntents.remove(commandId);
      const taskEvent = recorded.value.storedEvents.find(
        (stored) => stored.event.type === "subagent.updated",
      );
      if (taskEvent?.event.type === "subagent.updated") {
        yield* followOne(parentThreadId, taskEvent.event.payload.id).pipe(Effect.forkIn(followers));
      }
    }).pipe(
      Effect.scoped,
      Effect.catch((error) =>
        Effect.flatMap(refused(error), (gone) =>
          gone ? launchIntents.remove(commandId) : Effect.fail(error),
        ),
      ),
    );
  });

  const recoverLaunch = Effect.fn("RemoteDelegation.recoverLaunch")(function* ({
    commandId,
  }: LaunchIntent) {
    // Release the key between attempts so a caller can retry during backoff.
    const recovery = launchLocks
      .withLock(commandId, recoverOnce(commandId))
      .pipe(Effect.retry({ schedule: followRetry }), Effect.ignoreCause({ log: true }));
    // Every ask that hears nothing starts this, and one loop is enough.
    if (recovering.has(commandId)) return;
    recovering.add(commandId);
    yield* recovery.pipe(Effect.ensuring(Effect.sync(() => recovering.delete(commandId))));
  });

  const start: RemoteDelegation["Service"]["start"] = () =>
    forkParked(
      Effect.gen(function* () {
        // A finished task's follower has ended, so a Stop here that owes its
        // thread there a stop starts it again. Started before the scan below;
        // a Stop that slips between the two stays owed for the next start.
        yield* Stream.runForEach(threads.streamReactorEvents("lifecycle"), (event) =>
          event.type === "subagent.updated" && event.payload.remoteChild?.stoppedThere === false
            ? followOne(event.threadId, event.payload.id).pipe(Effect.forkIn(followers))
            : Effect.void,
        ).pipe(
          Effect.ignoreCause({ log: true }),
          Effect.forkIn(followers, { startImmediately: true }),
        );
        const open = yield* projections.getOpenRemoteDelegatedTasks;
        // Read after that scan, so a task recorded from one of these is followed once.
        yield* Effect.forEach(yield* launchIntents.list, recoverLaunch, {
          concurrency: "unbounded",
          discard: true,
        }).pipe(Effect.forkIn(followers));
        yield* Effect.forEach(
          Map.groupBy(open, (task) => task.parentThreadId),
          Effect.fn("RemoteDelegation.recoverParent")(function* ([parentThreadId, tasks]) {
            // An answer while this server was down must also withdraw the queued wake.
            const { runs } = yield* threads
              .getThreadRecords(parentThreadId, ["runs"], {
                runStatuses: ["queued"],
              })
              .pipe(Effect.orElseSucceed(() => ({ runs: [] })));
            const prefix = REMOTE_QUESTION_MESSAGE_PREFIX;
            const queued = new Map<string, Set<RuntimeRequestId>>();
            for (const { userMessageId } of runs) {
              if (!userMessageId?.startsWith(prefix)) continue;
              const separator = userMessageId.indexOf(":", prefix.length);
              if (separator < 0) continue;
              const key = userMessageId.slice(prefix.length, separator);
              const id = userMessageId.slice(separator + 1);
              if (!id.trim()) continue;
              const ids = queued.get(key) ?? new Set<RuntimeRequestId>();
              ids.add(RuntimeRequestId.make(id));
              queued.set(key, ids);
            }
            yield* Effect.forEach(
              tasks,
              ({ taskId }) =>
                followOne(parentThreadId, taskId, queued.get(encodeURIComponent(taskId))),
              { concurrency: "unbounded", discard: true },
            );
          }),
          {
            concurrency: "unbounded",
            discard: true,
          },
        );
      }).pipe(Effect.ignoreCause({ log: true })),
    );

  /**
   * Sends a job's stop to every linked environment that may run helpers for it: a helper launched
   * there leaves no record here, so only the environment running it knows. A read-only link never
   * ran one. Returns those that could not be told, here or further on.
   */
  const sendJobStop = Effect.fn("RemoteDelegation.sendJobStop")(
    function* (input: {
      readonly scope: McpInvocationContext.McpInvocationScope;
      readonly job: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
      /** The environments the stop has passed through, this one last. Empty in the lead's own. */
      readonly via: ReadonlyArray<EnvironmentId>;
      readonly requestId: string;
    }) {
      const targets = (yield* links.list).filter(
        (link) =>
          link.access !== "read-only" &&
          link.environmentId !== input.job.environmentId &&
          !input.via.includes(link.environmentId),
      );
      // A longer chain than the request can carry ends here.
      if (input.via.length > MAX_JOB_STOP_PASSES) return targets.map(unreachedLink);
      // So a silent environment further on is named rather than timing out the one that asked.
      const timeout = Duration.max(
        Duration.millis(
          Duration.toMillis(LINKED_JOB_STOP_TIMEOUT) -
            input.via.length * Duration.toMillis(JOB_STOP_TIMEOUT_STEP),
        ),
        JOB_STOP_TIMEOUT_STEP,
      );
      const reached = new Set<EnvironmentId>();
      const unreached = yield* Effect.forEach(
        targets,
        (link) =>
          forwarding
            .interruptThread(input.scope, link.environmentId, {
              threadId: input.job.threadId,
              job: { ...input.job, ...(input.via.length === 0 ? {} : { via: input.via }) },
              clientRequestId: `${input.requestId}:${link.environmentId}`,
            })
            .pipe(
              Effect.timeout(timeout),
              Effect.map((result) => {
                reached.add(link.environmentId);
                return result.unreached ?? [];
              }),
              Effect.catch((error) =>
                Effect.logWarning("Unable to stop a job on a linked computer", {
                  environmentId: link.environmentId,
                  error,
                }).pipe(Effect.as([unreachedLink(link)])),
              ),
            ),
        { concurrency: "unbounded" },
      );
      // The lead's own environment stops every helper where it gets through. One further on that did
      // not get through to the same computer, such as over an older version, then changes nothing.
      const stopped = ({ environmentId }: OrchestratorMcpUnreachedComputer) =>
        input.via.length === 0 && environmentId !== undefined && reached.has(environmentId);
      const missing = unreached.flat().filter((computer) => !stopped(computer));
      return [
        ...new Map(
          missing.map((computer) => [computer.environmentId ?? computer.label, computer]),
        ).values(),
      ];
    },
    Effect.catch((error) =>
      Effect.logWarning("Unable to read the linked computers", error).pipe(
        Effect.as([{ label: "linked computers" }]),
      ),
    ),
  );

  const passJobStop: RemoteDelegation["Service"]["passJobStop"] = (input) =>
    sendJobStop({ ...input, via: [...input.via, hereId] });

  // This computer's own "Stop whole job".
  yield* threads.registerLinkedJobStop(({ lead, commandId }) =>
    Effect.gen(function* () {
      if ((yield* links.list).length === 0) return [];
      const { thread } = yield* threads.getThreadRecords(lead, []);
      const unreached = yield* sendJobStop({
        scope: {
          environmentId: hereId,
          requestNamespace: `job-stop:${lead}`,
          thread: {
            threadId: lead,
            providerSessionId: `job-stop:${lead}`,
            providerInstanceId: thread.providerInstanceId,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 0,
        },
        job: { environmentId: hereId, threadId: lead },
        via: [],
        requestId: commandId,
      });
      return [...new Set(unreached.map(({ label }) => label))];
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Unable to read the linked computers", error).pipe(
          Effect.as(["linked computers"]),
        ),
      ),
    ),
  );

  return RemoteDelegation.of({
    delegate,
    sending,
    followUp,
    cancel,
    runStatus,
    passJobStop,
    start,
  });
});

/** A defect, logged, as a failure, so a retry covers it. */
const failOnDefect = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.catchDefect(effect, (defect) =>
    Effect.logWarning("A remote task's follower hit a defect", Cause.die(defect)).pipe(
      Effect.andThen(Effect.fail(new Cause.UnknownError(defect, "A follower hit a defect."))),
    ),
  );

const isTerminal = (status: string) =>
  status === "completed" ||
  status === "failed" ||
  status === "cancelled" ||
  status === "interrupted" ||
  status === "rolled_back";

const terminalStatus = (status: string): "completed" | "failed" | "cancelled" | "interrupted" =>
  status === "completed" || status === "failed" || status === "interrupted" ? status : "cancelled";

export const layer = Layer.effect(RemoteDelegation, make);
