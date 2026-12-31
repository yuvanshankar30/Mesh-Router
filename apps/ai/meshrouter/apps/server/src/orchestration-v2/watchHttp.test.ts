import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@meshrouter/contracts/auth";
import { EventId, ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { EnvironmentHttpApi } from "@meshrouter/contracts/environmentHttp";
import type { ManagedPolicySummary } from "@meshrouter/contracts/managedPolicy";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import type * as ProviderAdapter from "@meshrouter/provider-core/server/ProviderAdapter";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../auth/http.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as WatchHttp from "./watchHttp.ts";

class WatchTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.watch) {}

const projectId = ProjectId.make("project:watch");
const codex = ProviderInstanceId.make("codex");
const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
  instanceId: codex,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("no provider runs in this test"),
};

const READ = [AuthOrchestrationReadScope];
const WATCH = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
const messageId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const chosen = { account: "codex", model: "gpt-5.1-codex" };

/** The real routes, sign-in, launch and dispatch over an empty database, with one project. */
const serve = Effect.fnUntraced(function* (options?: {
  readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
  readonly managedPolicy?: ManagedPolicySummary;
  readonly stopDelegatedTasks?: ThreadManagementService.ThreadManagementServiceShape["stopDelegatedTasks"];
}) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "watch-http-" });
  const database = SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer));
  const support = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "mesh-watch-test-",
    name: "watch-http",
    baseDir: root,
    adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([adapter]),
    databaseLayer: database,
    settingsLayer: ServerSettings.layerTest(options?.settings, options?.managedPolicy).pipe(
      Layer.orDie,
    ),
  });
  const provider = {
    instanceId: codex,
    driver: "codex",
    enabled: true,
    status: "ready",
    displayName: "Codex",
    models: [{ slug: "gpt-5.1-codex", name: "GPT-5.1 Codex", isDefault: true }],
  } as unknown as ServerProvider;
  const services = yield* Layer.build(
    Layer.mergeAll(
      EnvironmentAuth.layer.pipe(
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provide(ServerEnvironment.layerIdentity),
        Layer.provide(database),
      ),
      DocumentText.layer,
      Layer.succeed(
        ServerRuntimeStartup.ServerRuntimeStartup,
        ServerRuntimeStartup.ServerRuntimeStartup.of({
          awaitCommandReady: Effect.void,
          markHttpListening: Effect.void,
          enqueueCommand: (effect) => effect,
        }),
      ),
    ).pipe(
      Layer.provideMerge(support),
      Layer.provideMerge(ServerConfig.layerTest(root, { prefix: "mesh-watch-test-" })),
      Layer.provideMerge(
        HttpPlatform.layer.pipe(
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          Layer.provideMerge(Etag.layerWeak),
        ),
      ),
    ),
  );
  const at = "2026-10-18T00:00:00.000Z";
  yield* Context.get(services, ProjectStore.ProjectStoreV2).apply({
    sequence: 1,
    eventId: EventId.make("seed:project:watch"),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: at,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "Garden",
      workspaceRoot: root,
      defaultModelSelection: null,
      scripts: [],
      createdAt: at,
      updatedAt: at,
    },
  });
  const auth = Context.get(services, EnvironmentAuth.EnvironmentAuth);
  const threads = Context.get(services, ThreadManagementService.ThreadManagementService);
  const served = Context.add(services, ThreadManagementService.ThreadManagementService, {
    ...threads,
    ...(options?.stopDelegatedTasks && { stopDelegatedTasks: options.stopDelegatedTasks }),
  }).pipe(
    Context.add(ProviderRegistry.ProviderRegistry, {
      ...Context.get(services, ProviderRegistry.ProviderRegistry),
      getProviders: Effect.succeed([provider]),
    }),
  );
  const { handler } = yield* Effect.acquireRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        HttpApiBuilder.layer(WatchTestApi).pipe(
          Layer.provide(WatchHttp.layer),
          Layer.provide(AuthHttp.layerAuthenticatedAuth),
          Layer.provide(Layer.succeedContext(served)),
        ),
        { disableLogger: true },
      ),
    ),
    ({ dispose }) => Effect.promise(dispose),
  );
  const context = Context.pick(SecureRandom.SecureRandom)(services);
  const key = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
    auth.issueSession({ scopes, label: "Apple Watch" });
  const call = Effect.fnUntraced(function* (
    token: string | undefined,
    path: string,
    body?: unknown,
    headers: Readonly<Record<string, string>> = {},
  ) {
    const response = yield* Effect.promise(() =>
      handler(
        new Request(`http://127.0.0.1/api/watch/${path}`, {
          headers: {
            ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
            ...headers,
          },
          ...(body === undefined
            ? {}
            : { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }),
        }),
        context as never,
      ),
    );
    return {
      status: response.status,
      body: (yield* Effect.promise(() => response.json())) as Record<string, any>,
    };
  });
  return {
    auth,
    key,
    call,
    threads,
    projects: Context.get(services, ProjectStore.ProjectStoreV2),
  };
});

const layerNode = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const live = <E>(
  name: string,
  run: () => Effect.Effect<void, E, Scope.Scope | Layer.Success<typeof layerNode>>,
) => it.live(name, () => run().pipe(Effect.scoped, Effect.provide(layerNode)));

live("a Watch lists, starts, reads, answers and stops chats with its own key", () =>
  Effect.gen(function* () {
    const { key, call, threads } = yield* serve();
    const { token } = yield* key(WATCH);

    assert.deepEqual((yield* call(token, "home")).body, {
      computers: [
        {
          id: "env-local",
          label: "Test",
          online: true,
          projects: [{ id: projectId, title: "Garden" }],
          threads: [],
        },
      ],
    });
    assert.deepEqual((yield* call(token, "accounts")).body, {
      accounts: [
        {
          id: "codex",
          kind: "codex",
          name: "Codex",
          model: "gpt-5.1-codex",
          models: [{ id: "gpt-5.1-codex", name: "GPT-5.1 Codex", options: [] }],
        },
      ],
    });

    // `computer` is what the gate needs; here there is only one.
    const first = { computer: "any", id: messageId(1), text: "Water\nthe plants", ...chosen };
    const started = yield* call(token, "send", { ...first, project: projectId });
    assert.deepEqual(started, { status: 200, body: { thread: messageId(1) } });
    const again = yield* call(token, "send", { ...first, project: projectId });
    assert.deepEqual(again, started);

    const { body: home } = yield* call(token, "home");
    assert.lengthOf(home.computers[0].threads, 1);
    const listed = home.computers[0].threads[0];
    assert.include(listed, {
      id: messageId(1),
      project: projectId,
      account: "codex",
      model: "gpt-5.1-codex",
    });
    assert.isFalse(Number.isNaN(Date.parse(listed.updatedAt)));

    const { body: chat } = yield* call(token, `thread?thread=${messageId(1)}`);
    assert.include(chat, { id: messageId(1), account: "codex" });
    assert.deepEqual(chat.agents, { running: 0, stoppable: 0, unreached: 0 });
    assert.lengthOf(chat.messages, 1);
    assert.include(chat.messages[0], { mine: true, text: "Water\nthe plants", cut: false });
    assert.isFalse(Number.isNaN(Date.parse(chat.messages[0].at)));

    const reply = { id: messageId(2), thread: messageId(1), text: "And the roses" };
    assert.equal((yield* call(token, "send", reply)).status, 200);
    assert.equal((yield* call(token, "send", reply)).status, 200);
    const projection = yield* threads.getThreadProjection(ThreadId.make(messageId(1)));
    const sent = projection.messages.filter((message) => message.role === "user");
    assert.deepEqual(
      sent.map((message) => message.text),
      ["Water\nthe plants", "And the roses"],
    );
    for (const message of sent) {
      assert.include(message, { createdBy: "user", creationSource: "mobile" });
    }

    const run = projection.runs[0]!;
    const stopped = yield* call(token, "stop", { thread: messageId(1), run: run.id });
    assert.deepEqual(stopped, { status: 200, body: {} });
    const after = yield* threads.getThreadProjection(ThreadId.make(messageId(1)));
    assert.include(["interrupted", "cancelled"], after.runs[0]?.status);

    const agents = yield* call(token, "stop-agents", { thread: messageId(1) });
    assert.deepEqual(agents, { status: 200, body: {} });
  }),
);

live("a missing, wrong, ended or removed key gets the one code the Watch knows", () =>
  Effect.gen(function* () {
    const { auth, key, call } = yield* serve();
    const refused = { status: 401, body: { error: "computer_token" } };
    assert.deepEqual(yield* call(undefined, "home"), refused);
    assert.deepEqual(yield* call("not-a-key", "home"), refused);
    const removed = yield* key(WATCH);
    assert.equal((yield* call(removed.token, "home")).status, 200);
    yield* auth.revokeSession(removed.sessionId);
    assert.deepEqual(yield* call(removed.token, "home"), refused);
    assert.deepEqual(
      yield* call(removed.token, "send", { id: messageId(1), text: "Hi", ...chosen }),
      refused,
    );
  }),
);

live("a cookie is no key here, since any page could send it", () =>
  Effect.gen(function* () {
    const { auth, key, call } = yield* serve();
    const { token } = yield* key(WATCH);
    const { sessionCookieName } = yield* auth.getDescriptor();
    const cookie = { cookie: `${sessionCookieName}=${token}` };
    assert.equal((yield* call(undefined, "home", undefined, cookie)).status, 401);
  }),
);

live("a key that may only read sends and stops nothing", () =>
  Effect.gen(function* () {
    const { key, call, threads } = yield* serve();
    const { token } = yield* key(READ);
    const denied = { status: 403, body: { error: "not_allowed" } };
    const message = { id: messageId(1), text: "Hi", project: projectId, ...chosen };
    assert.equal((yield* call(token, "home")).status, 200);
    assert.deepEqual(yield* call(token, "send", message), denied);
    assert.deepEqual(yield* call(token, "stop", { thread: "one", run: "two" }), denied);
    assert.deepEqual(yield* call(token, "stop-agents", { thread: "one" }), denied);
    assert.lengthOf(yield* threads.listProjectThreads({ includeSubagents: true }), 0);

    const { token: writeOnly } = yield* key([AuthOrchestrationOperateScope]);
    assert.deepEqual(yield* call(writeOnly, "home"), denied);
    // Signing an account out needs more than the Watch's key has, as over the socket.
    const { token: watch } = yield* key(WATCH);
    assert.deepEqual(yield* call(watch, "send", { ...message, text: "/logout" }), denied);
  }),
);

live("unknown chats and projects are not found, and bad bodies are refused", () =>
  Effect.gen(function* () {
    const { key, call } = yield* serve();
    const { token } = yield* key(WATCH);
    const missing = { status: 404, body: { error: "not_found" } };
    const bad = { status: 400, body: { error: "bad_request" } };
    const message = { id: messageId(1), text: "Hi", ...chosen };
    assert.deepEqual(yield* call(token, "thread?thread=nowhere"), missing);
    assert.deepEqual(yield* call(token, "send", { ...message, project: "elsewhere" }), missing);
    assert.deepEqual(yield* call(token, "send", { ...message, thread: "nowhere" }), missing);
    assert.deepEqual(yield* call(token, "stop", { thread: "nowhere", run: "one" }), missing);
    assert.deepEqual(yield* call(token, "stop-agents", { thread: "nowhere" }), missing);

    assert.deepEqual(yield* call(token, "thread"), bad);
    assert.deepEqual(yield* call(token, "send", "not json"), bad);
    assert.deepEqual(yield* call(token, "send", { ...message, project: projectId, id: "1" }), bad);
    assert.deepEqual(
      yield* call(token, "send", { ...message, project: projectId, text: " " }),
      bad,
    );
    const long = { ...message, project: projectId, text: "a".repeat(70_000) };
    assert.deepEqual(yield* call(token, "send", long), bad);
  }),
);

live("a new chat follows the computer's own setting, never above the managed limit", () =>
  Effect.gen(function* () {
    const mode = Effect.fnUntraced(function* (options: Parameters<typeof serve>[0]) {
      const { key, call, threads } = yield* serve(options);
      const { token } = yield* key(WATCH);
      const message = { id: messageId(1), text: "Hi", project: projectId, ...chosen };
      assert.equal((yield* call(token, "send", message)).status, 200);
      const { thread } = yield* threads.getThreadProjection(ThreadId.make(messageId(1)));
      return thread.runtimeMode;
    });
    const settings = { defaultRuntimeMode: "auto-accept-edits" as const };
    assert.equal(yield* mode({ settings }), "auto-accept-edits");
    const managedPolicy = {
      limits: { maxRuntimeMode: "approval-required" },
    } as unknown as ManagedPolicySummary;
    assert.equal(yield* mode({ settings, managedPolicy }), "approval-required");
  }),
);

live("stopping a job's agents says which part was not reached, or that it is not done", () =>
  Effect.gen(function* () {
    const asked: Array<unknown> = [];
    let failure:
      | ThreadManagementService.LinkedJobStopError
      | Orchestrator.OrchestratorProjectionError = new ThreadManagementService.LinkedJobStopError({
      unreached: ["Studio", "Attic"],
    });
    const { key, call } = yield* serve({
      stopDelegatedTasks: (input) => {
        asked.push(input);
        return Effect.fail(failure);
      },
    });
    const { token } = yield* key(WATCH);
    const message = { id: messageId(1), text: "Hi", project: projectId, ...chosen };
    assert.equal((yield* call(token, "send", message)).status, 200);
    const stop = call(token, "stop-agents", { thread: messageId(1) });
    assert.deepEqual(yield* stop, { status: 200, body: { unreached: "2" } });
    assert.deepInclude(asked[0], { threadId: messageId(1), wholeJob: true });
    failure = new Orchestrator.OrchestratorProjectionError({
      threadId: ThreadId.make(messageId(1)),
      cause: "broken",
    });
    assert.deepEqual(yield* stop, { status: 502, body: { error: "stop_incomplete" } });
  }),
);
