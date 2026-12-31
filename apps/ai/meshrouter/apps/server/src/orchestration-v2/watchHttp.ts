/**
 * What the Apple Watch asks this computer itself. The answers are those of the website's gate
 * (apps/ai/gate/src/watch.ts): both shape them with `@meshrouter/shared/watchAnswers`. Sending and
 * stopping go through the same services, checks and queue as the WebSocket's commands (ws.ts).
 */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
} from "@meshrouter/contracts/auth";
import { CommandId, MessageId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import {
  EnvironmentAuthenticatedPrincipal,
  EnvironmentAuthInvalidError,
  EnvironmentHttpApi,
  EnvironmentWatchKeyRefusal,
} from "@meshrouter/contracts/environmentHttp";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2Command,
  OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadShell,
} from "@meshrouter/contracts/orchestrationV2";
import { isRunning, jobAgents } from "@meshrouter/shared/jobAgents";
import {
  WATCH_ID,
  WATCH_KEY_REFUSED,
  WATCH_THREADS,
  watchAccounts,
  watchChat,
  watchField,
  type WatchInput,
  watchLists,
  watchMessage,
  WatchRefusal,
  watchRuntimeMode,
  watchStop,
} from "@meshrouter/shared/watchAnswers";
import * as ByteSize from "effect/ByteSize";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { annotateEnvironmentRequest } from "../auth/http.ts";
import { requiredScopesForRpcCall } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { requestUrl } from "../requestUrl.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CanRememberProjectApproval } from "./CommandPolicy.ts";
import { CanChangeJobTokenBudget } from "./JobTokenUsage.ts";
import * as ProjectStore from "./ProjectStore.ts";
import {
  buildBoundedThreadProjection,
  THREAD_HISTORY_PAGE_POLICY,
  THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
} from "./threadHistoryPaging.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";
import { projectThreadProjectionForWire } from "./WireProjection.ts";

const BODY_BYTES = 64 * 1024;
const ACTIVE_TASKS = ["idle", "pending", "running", "waiting"] as const;

const isWatchRefusal = (error: unknown): error is WatchRefusal => error instanceof WatchRefusal;
const isAuthInvalid = Schema.is(EnvironmentAuthInvalidError);
const isLinkedJobStopError = Schema.is(ThreadManagementService.LinkedJobStopError);

/** The shared rules read dates as text, as the gate gets them. */
const withTextDates = (thread: OrchestrationV2ThreadShell) => ({
  ...thread,
  updatedAt: DateTime.formatIso(thread.updatedAt),
  archivedAt: thread.archivedAt && DateTime.formatIso(thread.archivedAt),
  deletedAt: thread.deletedAt && DateTime.formatIso(thread.deletedAt),
});

const decodeCommand = Schema.decodeUnknownEffect(Schema.toCodecJson(OrchestrationV2Command));
const decodeLaunch = Schema.decodeUnknownEffect(
  Schema.toCodecJson(OrchestrationV2ThreadLaunchInput),
);
const decodeBody = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const badRequest = () => new WatchRefusal(400, "bad_request");
const notFound = () => new WatchRefusal(404, "not_found");

/** The shared rules throw a refusal; anything else they throw is a defect. */
const shaped = <A>(shape: () => A) =>
  Effect.try({
    try: shape,
    catch: (error) => {
      if (isWatchRefusal(error)) return error;
      throw error;
    },
  });

const refuse = (status: number, code: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: code },
    { status, headers: { "cache-control": "no-store" } },
  );

const readInput = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const text = yield* request.text.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(BODY_BYTES)),
    Effect.mapError(badRequest),
  );
  // The server's reader may leave the limit to the content-length header.
  if (Buffer.byteLength(text) > BODY_BYTES) return yield* Effect.fail(badRequest());
  return yield* decodeBody(text).pipe(Effect.mapError(badRequest));
});

const requireScopes = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
  const principal = yield* EnvironmentAuthenticatedPrincipal;
  if (scopes.some((scope) => !principal.scopes.has(scope))) {
    return yield* Effect.fail(new WatchRefusal(403, "not_allowed"));
  }
  return principal;
});

/** Runs one call and answers its failure as the gate does, so the Watch reads one set of codes. */
const answer =
  (scope: AuthEnvironmentScope, failure = "computer_refused") =>
  <E, R>(call: Effect.Effect<unknown, E, R>) =>
    requireScopes([scope]).pipe(
      Effect.andThen(call),
      Effect.map((body) =>
        HttpServerResponse.jsonUnsafe(body, { headers: { "cache-control": "no-store" } }),
      ),
      Effect.catch((error) => {
        if (isWatchRefusal(error)) return Effect.succeed(refuse(error.status, error.code));
        return Effect.logWarning("watch call failed", { cause: error }).pipe(
          Effect.as(refuse(502, failure)),
        );
      }),
    );

function isThreadNotFound(error: unknown): boolean {
  return (
    Predicate.hasProperty(error, "cause") &&
    Predicate.hasProperty(error.cause, "_tag") &&
    error.cause._tag === "ProjectionStoreThreadNotFoundError"
  );
}

/**
 * Only a key in the Authorization header may use these calls: a browser's cookie is sent by any
 * page, a header is not. A refused key gets the code that the Watch app knows.
 */
const layerKeyRefusal = Layer.succeed(
  EnvironmentWatchKeyRefusal,
  EnvironmentWatchKeyRefusal.of(
    Effect.fnUntraced(function* (httpEffect) {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!request.headers.authorization) return refuse(401, WATCH_KEY_REFUSED);
      return yield* httpEffect.pipe(
        Effect.catchIf(isAuthInvalid, () => Effect.succeed(refuse(401, WATCH_KEY_REFUSED))),
      );
    }),
  ),
);

const layerGroup = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "watch",
  Effect.fnUntraced(function* (handlers) {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const providers = yield* ProviderRegistry.ProviderRegistry;
    const settings = yield* ServerSettings.ServerSettingsService;
    const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
    const random = yield* SecureRandom.SecureRandom;
    const intakeContext = yield* Effect.context<
      | ThreadManagementService.ThreadManagementService
      | ThreadLaunchService.ThreadLaunchService
      | FileSystem.FileSystem
      | ServerConfig.ServerConfig
      | ServerSettings.ServerSettingsService
      | DocumentText.DocumentText
    >();
    const newCommandId = random.uuidV4().pipe(Effect.map((id) => CommandId.make(`watch:${id}`)));

    const home = Effect.gen(function* () {
      const { environmentId, label } = yield* environment.getDescriptor;
      const listed = yield* threads.listProjectThreads({ includeSubagents: true });
      const newest = listed
        .filter((thread) => thread.lineage.parentThreadId === null)
        .slice(0, WATCH_THREADS)
        .map((thread) => thread.id);
      const shell =
        newest.length === 0
          ? []
          : yield* threads.readShellSnapshot({ location: "active", threadIds: newest }).pipe(
              Effect.flatten,
              Effect.map((snapshot) => snapshot.threads.map(withTextDates)),
            );
      const lists = watchLists({ projects: yield* projects.listShells(), threads: shell });
      return { computers: [{ id: environmentId, label, online: true, ...lists }] };
    });

    /** Undefined when they could not be read, so the Watch shows no number, not a wrong one. */
    const countAgents = Effect.fnUntraced(
      function* (threadId: ThreadId) {
        const [family, own] = yield* Effect.all([
          threads.readShellSnapshot({ location: "active", familyOf: threadId }).pipe(
            Effect.flatten,
            Effect.map((snapshot) => snapshot.threads.map(withTextDates)),
          ),
          threads.getThreadRecords(threadId, ["subagents"], { subagentStatuses: ACTIVE_TASKS }),
        ]);
        const agents = jobAgents(
          { computer: "here", thread: threadId },
          new Map([["here" as const, family]]),
        ).filter((agent) => isRunning(agent.thread));
        // A task handed to a linked computer has its thread there. Stopping it goes through here.
        const away = own.subagents.filter(
          (task) =>
            task.childThreadId === null && task.remoteChild !== undefined && task.status !== "idle",
        ).length;
        return {
          running: agents.length + away,
          stoppable: agents.filter((agent) => agent.ends).length + away,
          unreached: 0,
        };
      },
      Effect.catch((cause) =>
        Effect.logWarning("watch could not count a job's agents", { cause }).pipe(
          Effect.as(undefined),
        ),
      ),
    );

    const thread = Effect.fnUntraced(function* (input: WatchInput) {
      const threadId = ThreadId.make(yield* shaped(() => watchField(input, "thread", WATCH_ID)));
      const [projection, agents] = yield* Effect.all(
        [
          threads
            .getThreadSnapshotWindow(threadId, {
              rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
              deferWork: false,
              pruneOffWindowMessages: false,
              detachPrompt: false,
              userTurnLimit: THREAD_HISTORY_PAGE_POLICY.maxUserTurns,
            })
            .pipe(
              Effect.mapError((error) => (isThreadNotFound(error) ? notFound() : error)),
              Effect.map(
                (snapshot) =>
                  buildBoundedThreadProjection({
                    projection: projectThreadProjectionForWire(snapshot.projection),
                    snapshotSequence: snapshot.snapshotSequence,
                  }).projection,
              ),
            ),
          countAgents(threadId),
        ],
        { concurrency: 2 },
      );
      const messages = projection.messages.map((message) => ({
        ...message,
        createdAt: DateTime.formatIso(message.createdAt),
      }));
      return watchChat(threadId, { ...projection, messages }, agents);
    });

    const requireThread = Effect.fnUntraced(function* (id: string) {
      const shell = yield* threads.getThreadShell(ThreadId.make(id));
      if (shell === null || shell.deletedAt !== null) return yield* Effect.fail(notFound());
    });

    // As ws.ts sends a person's command: the same queue, provenance, intake and rights.
    const dispatch = Effect.fnUntraced(function* (json: unknown) {
      const command = yield* decodeCommand(json).pipe(Effect.mapError(badRequest));
      const { scopes } = yield* requireScopes(
        requiredScopesForRpcCall(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, command),
      );
      yield* startup.enqueueCommand(
        ThreadMessageIntake.dispatchCommand(
          ThreadManagementService.withCreationProvenance(command, {
            createdBy: "user",
            creationSource: "mobile",
          }),
          { managesProviders: scopes.has(AuthProvidersManageScope) },
        ).pipe(
          Effect.provide(intakeContext),
          Effect.provideService(CanRememberProjectApproval, scopes.has(AuthSettingsWriteScope)),
          Effect.provideService(CanChangeJobTokenBudget, scopes.has(AuthSettingsWriteScope)),
        ),
      );
    });

    const launch = Effect.fnUntraced(function* (json: unknown) {
      const input = yield* decodeLaunch(json).pipe(Effect.mapError(badRequest));
      yield* requireScopes(
        requiredScopesForRpcCall(ORCHESTRATION_V2_WS_METHODS.launchThread, input),
      );
      const project = yield* projects.get(input.projectId);
      if (Option.isNone(project)) return yield* Effect.fail(notFound());
      const { threadId, initialMessage: first } = input;
      if (threadId === undefined || first === undefined) return yield* Effect.fail(badRequest());
      yield* startup.enqueueCommand(
        Effect.gen(function* () {
          const launches = yield* ThreadLaunchService.ThreadLaunchService;
          yield* ThreadMessageIntake.launchThread({
            commandId: input.commandId,
            threadId,
            projectId: input.projectId,
            title: input.title,
            generateTitle: true,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            workspaceStrategy: yield* launches.resolveClientWorkspaceStrategy(input),
            initialMessage: {
              messageId: first.messageId ?? MessageId.make(`${threadId}:1`),
              text: first.text,
              attachments: first.attachments,
            },
            createdBy: "user",
            creationSource: "mobile",
          });
        }).pipe(Effect.provide(intakeContext)),
      );
    });

    const send = Effect.fnUntraced(function* (input: WatchInput) {
      const message = yield* shaped(() => watchMessage(input));
      if (message.kind === "reply") {
        yield* requireThread(message.thread);
        yield* dispatch(message.command);
      } else {
        const mode = watchRuntimeMode(
          {
            settings: yield* settings.getSettings,
            managedPolicy: settings.managedPolicy,
          },
          message.project,
        );
        yield* launch(message.launch(mode));
      }
      return { thread: message.thread };
    });

    const stop = Effect.fnUntraced(function* (input: WatchInput) {
      const commandId = yield* newCommandId;
      const command = yield* shaped(() => watchStop(input, commandId));
      yield* requireThread(command.threadId);
      yield* dispatch(command);
      return {};
    });

    /** The chat's own reply keeps going. Linked computers' part of the job is stopped from here. */
    const stopAgents = Effect.fnUntraced(function* (input: WatchInput) {
      const id = yield* shaped(() => watchField(input, "thread", WATCH_ID));
      yield* requireThread(id);
      const commandId = yield* newCommandId;
      return yield* startup
        .enqueueCommand(
          threads.stopDelegatedTasks({ threadId: ThreadId.make(id), commandId, wholeJob: true }),
        )
        .pipe(
          Effect.as({}),
          Effect.catchIf(isLinkedJobStopError, (error) =>
            Effect.succeed({ unreached: String(error.unreached.length) }),
          ),
        );
    });

    const query = (request: HttpServerRequest.HttpServerRequest): WatchInput =>
      Option.match(requestUrl(request), {
        onNone: () => ({}),
        onSome: (url) => Object.fromEntries(url.searchParams),
      });

    return handlers
      .handle(
        "home",
        Effect.fn("environment.watch.home")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          return yield* home.pipe(answer(AuthOrchestrationReadScope));
        }),
      )
      .handle(
        "thread",
        Effect.fn("environment.watch.thread")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          return yield* thread(query(args.request)).pipe(answer(AuthOrchestrationReadScope));
        }),
      )
      .handle(
        "accounts",
        Effect.fn("environment.watch.accounts")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          return yield* providers.getProviders.pipe(
            Effect.map(watchAccounts),
            answer(AuthOrchestrationReadScope),
          );
        }),
      )
      .handle(
        "send",
        Effect.fn("environment.watch.send")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          return yield* readInput(args.request).pipe(
            Effect.flatMap(send),
            answer(AuthOrchestrationOperateScope),
          );
        }),
      )
      .handle(
        "stop",
        Effect.fn("environment.watch.stop")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          return yield* readInput(args.request).pipe(
            Effect.flatMap(stop),
            answer(AuthOrchestrationOperateScope),
          );
        }),
      )
      .handle(
        "stopAgents",
        Effect.fn("environment.watch.stopAgents")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.identifier);
          return yield* readInput(args.request).pipe(
            Effect.flatMap(stopAgents),
            answer(AuthOrchestrationOperateScope, "stop_incomplete"),
          );
        }),
      );
  }),
);

export const layer = layerGroup.pipe(Layer.provide(layerKeyRefusal));
