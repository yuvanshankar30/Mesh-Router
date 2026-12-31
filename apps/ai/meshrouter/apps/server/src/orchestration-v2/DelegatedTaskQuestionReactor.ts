import {
  CommandId,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
} from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2Subagent,
} from "@meshrouter/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { reportLabel } from "@meshrouter/provider-core/server/notification";
import * as KeyedLock from "@meshrouter/shared/KeyedLock";

import { forkParked } from "../serverActivation.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import {
  delegatedTaskQuestionKey,
  delegatedTaskQuestionMessageId,
  isDelegatedTaskQuestionWake,
} from "./NotificationMailbox.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export class DelegatedTaskQuestionReactor extends Context.Service<
  DelegatedTaskQuestionReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("meshrouter/orchestration-v2/DelegatedTaskQuestionReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const outbox = yield* EffectOutbox.EffectOutboxV2;

  const wakeParent = Effect.fnUntraced(function* (
    task: OrchestrationV2Subagent,
    request: OrchestrationV2RuntimeRequest,
    options: { readonly working?: boolean; readonly cutRunId?: RunId } = {},
  ) {
    if (task.childThreadId === null) return;
    const key = delegatedTaskQuestionKey(task.threadId, request.id, options.cutRunId);
    const label = reportLabel(task.title?.trim() || task.prompt);
    const situation =
      request.responseCapability.type === "message" && options.working !== false
        ? `Delegated task ${task.id} asked a question and is still working.`
        : `Delegated task ${task.id} is blocked on a question and cannot continue until it is answered.`;
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`server:delegated-task-question:${key}`),
      threadId: task.threadId,
      messageId: delegatedTaskQuestionMessageId(key),
      text: `${situation} Read it with mesh_pending_request action read, threadId ${task.childThreadId}, and requestId ${request.id}. Answer it with action respond when the answer follows from the task or the user's instructions; otherwise ask the user, then answer it. If it is no longer pending, it was answered or dismissed.`,
      notification: {
        source: { kind: "delegated_task", taskIds: [task.id], childThreadId: task.childThreadId },
        outcome: "updated",
        summary: `Delegated task${label === undefined ? "" : ` "${label}"`} has a question`,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
  });

  const cancelQueuedWakes = Effect.fnUntraced(function* (
    parentThreadId: ThreadId,
    requestIds: ReadonlyArray<RuntimeRequestId>,
  ) {
    const parent = yield* projections.getThreadRecords(parentThreadId, ["runs"], {
      runStatuses: ["queued"],
    });
    for (const requestId of requestIds) {
      const queued = parent.runs.find(
        (run) =>
          run.status === "queued" &&
          isDelegatedTaskQuestionWake(run.userMessageId, parentThreadId, requestId),
      );
      if (queued === undefined) continue;
      yield* engine
        .dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(
            `server:delegated-task-question-cancel:${queued.userMessageId}`,
          ),
          threadId: parentThreadId,
          runId: queued.id,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("cancelling a delegated task question wake failed", {
              threadId: parentThreadId,
              requestId,
              cause,
            }),
          ),
        );
    }
  });

  const readAskingTask = Effect.fnUntraced(function* (childThreadId: ThreadId, runId?: RunId) {
    const child = yield* projections.getThread(childThreadId);
    if (child.lineage.parentThreadId === null) return;
    const {
      runs: [askingRun],
    } = yield* projections.getThreadRecords(child.id, ["runs"], {
      runIds: runId === undefined ? [] : [runId],
    });
    const run =
      askingRun ??
      (yield* projections.getThreadRecords(child.id, ["runs"], { latestRunLimit: 1 })).runs[0];
    const taskId =
      run?.delegatedTaskId ??
      (child.forkedFrom?.type === "node" ? child.forkedFrom.nodeId : undefined);
    if (taskId === undefined) return;
    const parent = yield* projections.getThreadRecords(
      child.lineage.parentThreadId,
      ["subagents", "runs"],
      { subagentIds: [taskId], runStatuses: ["preparing", "starting", "running"] },
    );
    const task = parent.subagents.find((candidate) => candidate.origin === "app_owned");
    if (task === undefined || parent.thread.archivedAt !== null || parent.thread.deletedAt !== null)
      return;
    return { parent, task };
  });

  /** The cut run whose wake never reached the parent's work, or `null` when the parent was told. */
  const readLostWake = Effect.fnUntraced(function* (
    parentThreadId: ThreadId,
    requestId: RuntimeRequestId,
  ) {
    let cutRunId: RunId | undefined;
    while (true) {
      const key = delegatedTaskQuestionKey(parentThreadId, requestId, cutRunId);
      const messageId = delegatedTaskQuestionMessageId(key);
      const {
        messages: [message],
      } = yield* projections.getThreadRecords(parentThreadId, ["messages"], {
        messageIds: [messageId],
      });
      if (message === undefined) return { cutRunId };
      if (message.runId === null) return null;
      const { runs } = yield* projections.getThreadRecords(parentThreadId, ["runs"], {
        runIds: [message.runId],
        includeRestartContinuations: true,
      });
      const run = runs.find((candidate) => candidate.id === message.runId);
      if (run?.status !== "cancelled") return null;
      if (runs.some((candidate) => candidate.restartContinuationOfRunId === run.id)) {
        if (run.userMessageId === messageId) return null;
        // The continuation knows a steered wake only if the provider took it before the restart.
        // Its transcript row reads "completed" from the start, so ask the steer itself.
        const effects = yield* outbox.listByCommandId(
          CommandId.make(`server:delegated-task-question:${key}`),
        );
        if (
          effects.some(
            (effect) =>
              effect.request.type === "provider-turn.steer" && effect.status === "succeeded",
          )
        )
          return null;
      }
      cutRunId = run.id;
    }
  });

  // A restart can cut a question's wake, or the wait that would have reported the question.
  const recoverQuestions = Effect.fnUntraced(
    function* (childThreadId: ThreadId, parentReactions: KeyedLock.KeyedRunner<ThreadId>) {
      const { parentThreadId } = (yield* projections.getThread(childThreadId)).lineage;
      if (parentThreadId === null) return;
      // A wake sent first would start in place of the parent's continuation.
      yield* outbox.awaitRestartContinuations(parentThreadId);
      yield* outbox.awaitRestartContinuations(childThreadId);
      yield* parentReactions.run(
        parentThreadId,
        Effect.gen(function* () {
          const { runtimeRequests } = yield* projections.getThreadRecords(
            childThreadId,
            ["runtimeRequests"],
            { runtimeRequestStatuses: ["pending"] },
          );
          const questions = runtimeRequests.filter((request) => request.kind === "user_input");
          const { nodes } = yield* projections.getThreadRecords(childThreadId, ["nodes"], {
            nodeIds: questions.map((request) => request.nodeId),
          });
          const child = yield* projections.getThreadRecords(childThreadId, ["runs"], {
            runStatuses: ["preparing", "starting", "running", "waiting"],
          });
          for (const request of questions) {
            const runId = nodes.find((node) => node.id === request.nodeId)?.runId;
            const asked = yield* readAskingTask(childThreadId, runId ?? undefined);
            if (
              asked === undefined ||
              ["completed", "failed", "cancelled", "interrupted"].includes(asked.task.status) ||
              asked.task.completionDelivery?.state === "disposed"
            )
              continue;
            const lost = yield* readLostWake(parentThreadId, request.id);
            if (lost === null) continue;
            yield* wakeParent(asked.task, request, {
              working: child.runs.length > 0,
              ...(lost.cutRunId === undefined ? {} : { cutRunId: lost.cutRunId }),
            });
          }
        }).pipe(
          // The runner forks this, so a failure here never reaches the caller.
          Effect.catchCause((cause) =>
            Effect.logWarning("recovering a delegated task question failed", {
              threadId: childThreadId,
              cause,
            }),
          ),
        ),
      );
    },
    (effect, childThreadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("recovering a delegated task question failed", {
            threadId: childThreadId,
            cause,
          }),
        ),
      ),
  );

  // Runs for every domain event; most events return before any work is needed.
  const handle: DelegatedTaskQuestionReactor["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "run.updated") {
        if (!["completed", "failed", "waiting"].includes(event.payload.status)) return;
        const parent = yield* projections.getThreadRecords(event.threadId, ["subagents"], {
          subagentRunIds: [event.payload.id],
          subagentStatuses: ["idle", "pending", "running", "waiting"],
        });
        if (parent.thread.archivedAt !== null || parent.thread.deletedAt !== null) return;
        for (const task of parent.subagents) {
          if (
            task.origin !== "app_owned" ||
            task.completionWake !== "settled_only" ||
            task.completionDelivery?.state === "disposed" ||
            task.childThreadId === null
          ) {
            continue;
          }
          // A question can arrive after the parent read, so check each child separately.
          const child = yield* projections.getThreadRecords(
            task.childThreadId,
            ["runtimeRequests"],
            {
              runtimeRequestStatuses: ["pending"],
            },
          );
          for (const request of child.runtimeRequests) {
            if (request.kind !== "user_input" || request.responseCapability.type !== "live") {
              continue;
            }
            yield* wakeParent(task, request).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("catching up a delegated task question failed", {
                  taskId: task.id,
                  requestId: request.id,
                  cause,
                }),
              ),
            );
          }
        }
        return;
      }
      if (event.type === "subagent.updated") {
        const task = event.payload;
        if (
          task.origin !== "app_owned" ||
          task.childThreadId === null ||
          !["completed", "failed", "cancelled", "interrupted"].includes(task.status)
        ) {
          return;
        }
        // A settled task can no longer use an answer to its still-pending questions.
        const { runtimeRequests } = yield* projections.getThreadRecords(task.childThreadId, [
          "runtimeRequests",
        ]);
        const questions = runtimeRequests.filter((request) => request.kind === "user_input");
        if (questions.length === 0) return;
        const { nodes } = yield* projections.getThreadRecords(task.childThreadId, ["nodes"], {
          nodeIds: questions.map((request) => request.nodeId),
        });
        const child = yield* projections.getThreadRecords(task.childThreadId, ["runs"], {
          runIds: nodes.flatMap((node) => node.runId ?? []),
        });
        const taskRunIds = new Set(
          child.runs
            .filter(
              (run) =>
                run.delegatedTaskId === task.id ||
                (run.delegatedTaskId === undefined &&
                  child.thread.forkedFrom?.type === "node" &&
                  child.thread.forkedFrom.nodeId === task.id),
            )
            .map((run) => run.id),
        );
        const taskNodeIds = new Set(
          nodes
            .filter((node) => node.runId !== null && taskRunIds.has(node.runId))
            .map((node) => node.id),
        );
        yield* cancelQueuedWakes(
          task.threadId,
          questions
            .filter((request) => taskNodeIds.has(request.nodeId))
            .map((request) => request.id),
        );
        return;
      }
      if (event.type !== "runtime-request.updated" || event.payload.kind !== "user_input") {
        return;
      }
      const { parentThreadId } = (yield* projections.getThread(event.threadId)).lineage;
      if (parentThreadId === null) return;
      const request = yield* projections.getRuntimeRequest(event.threadId, event.payload.id);
      if (event.payload.status !== "pending" || request?.status !== "pending") {
        yield* cancelQueuedWakes(parentThreadId, [event.payload.id]);
        return;
      }
      const asked = yield* readAskingTask(event.threadId, event.runId);
      if (asked === undefined) return;
      const { parent, task } = asked;
      // A blocking delegate_task wait delivers the question itself.
      if (
        task.completionWake === "settled_only" &&
        event.payload.responseCapability.type === "live" &&
        parent.runs.some((run) => run.id === task.runId)
      ) {
        return;
      }
      yield* wakeParent(task, request);
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("waking the parent of a delegated task question failed", {
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
  );

  // Every wake and cancel goes to the parent, so keying by it keeps a question's wake ahead of
  // its task's cancel while a busy parent's lock delays only that parent's reactions.
  const parentOf = (event: OrchestrationV2DomainEvent) => {
    switch (event.type) {
      case "run.updated":
        return Effect.succeed(event.threadId);
      case "subagent.updated":
        return Effect.succeed(event.payload.threadId);
      case "runtime-request.updated":
        return event.payload.kind === "user_input"
          ? projections
              .getThread(event.threadId)
              .pipe(Effect.map((child) => child.lineage.parentThreadId))
          : Effect.succeed(null);
      default:
        return Effect.succeed(null);
    }
  };

  const start: DelegatedTaskQuestionReactor["Service"]["start"] = Effect.fn(
    "DelegatedTaskQuestionReactor.start",
  )(function* () {
    const parentReactions = yield* KeyedLock.makeRunner<ThreadId>();
    yield* forkParked(
      projections.getRecoveryThreadIds("delegated-questions").pipe(
        Effect.flatMap((threadIds) =>
          Effect.forEach(threadIds, (threadId) => recoverQuestions(threadId, parentReactions), {
            concurrency: "unbounded",
            discard: true,
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("finding delegated task questions to recover failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      Stream.runForEach(engine.streamReactorEvents("lifecycle"), (event) =>
        parentOf(event).pipe(
          Effect.flatMap((parentThreadId) =>
            parentThreadId === null
              ? Effect.void
              : parentReactions.run(parentThreadId, handle(event)),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("finding the parent of a delegated task question failed", {
              threadId: event.threadId,
              cause,
            }),
          ),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("delegated task question event stream failed", { cause }),
        ),
      ),
    );
  });

  return { start, handle } satisfies DelegatedTaskQuestionReactor["Service"];
});

export const layer = Layer.effect(DelegatedTaskQuestionReactor, make);
