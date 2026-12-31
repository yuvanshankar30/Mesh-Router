/** An API account can move to another program while it has chats. Those chats carry on there. */
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderSessionId,
  ProviderTurnId,
  ThreadId,
} from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type * as ProviderAdapter from "@meshrouter/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";

const instanceId = ProviderInstanceId.make("api-deepseek");
const modelSelection = { instanceId, model: "deepseek-chat" };
const claude = ProviderDriverKind.make("claudeAgent");
const pi = ProviderDriverKind.make("pi");

/** The program the account runs on now, which a person changes on the account's page. */
let program = claude;
const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
  instanceId,
  get driver() {
    return program;
  },
  // One native thread per session, as Claude Code and Pi have it.
  getCapabilities: () =>
    Effect.succeed({
      ...CodexProviderCapabilities,
      sessions: {
        ...CodexProviderCapabilities.sessions,
        supportsMultipleProviderThreadsPerSession: false,
      },
    }),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("These tests only record what would run"),
};

const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = () => {
  program = claude;
  return Layer.mergeAll(
    layerDatabase,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "program-change" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer: layerDatabase, runEffectWorker: false },
    ),
  );
};

const threadId = ThreadId.make("thread:program-change");

const send = Effect.fn("send")(function* (name: string, queue = false) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`send-${name}`),
    threadId,
    messageId: MessageId.make(`message:${name}`),
    text: name,
    attachments: [],
    dispatchMode: { type: queue ? "queue_after_active" : "start_immediately" },
    ...(queue ? { explicitQueue: true } : {}),
    createdBy: "user",
    creationSource: "web",
  });
});

const read = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  return yield* projections.getThreadProjection(threadId);
});

const runFor = Effect.fn("runFor")(function* (name: string) {
  const projection = yield* read;
  const run = projection.runs.find((entry) => entry.userMessageId === `message:${name}`)!;
  const providerThread = projection.providerThreads.find(
    (entry) => entry.id === run.providerThreadId,
  )!;
  return { projection, run, providerThread };
});

/** The first turn on Claude Code, with a native conversation and a live session. */
const startOnClaude = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create"),
    threadId,
    projectId: ProjectId.make("project:program-change"),
    title: "Program change",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  yield* send("first");
  const { providerThread } = yield* runFor("first");
  const now = yield* DateTime.now;
  const sessionId = ProviderSessionId.make("session:claude");
  yield* projections.apply({
    id: EventId.make("claude:session"),
    type: "provider-session.attached",
    threadId,
    occurredAt: now,
    payload: {
      id: sessionId,
      driver: claude,
      providerInstanceId: instanceId,
      status: "ready",
      cwd: "/repo",
      model: modelSelection.model,
      capabilities: yield* adapter.getCapabilities(),
      createdAt: now,
      updatedAt: now,
      lastError: null,
    },
  });
  yield* projections.apply({
    id: EventId.make("claude:thread"),
    type: "provider-thread.updated",
    threadId,
    occurredAt: now,
    payload: {
      ...providerThread,
      providerSessionId: sessionId,
      nativeThreadRef: { driver: claude, nativeId: "claude-session-id", strength: "strong" },
      status: "idle",
    },
  });
  return providerThread.id;
});

const finish = Effect.fn("finish")(function* (name: string) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const { run } = yield* runFor(name);
  const now = yield* DateTime.now;
  yield* projections.apply({
    id: EventId.make(`finish:${name}`),
    type: "run.updated",
    threadId,
    occurredAt: now,
    payload: { ...run, status: "completed", startedAt: now, completedAt: now },
  });
});

it.effect("carries a chat on in the new program with a handover", () =>
  Effect.gen(function* () {
    const claudeThread = yield* startOnClaude;
    yield* finish("first");
    program = pi;
    yield* send("second");

    const { projection, providerThread } = yield* runFor("second");
    assert.strictEqual(providerThread.driver, pi);
    assert.notStrictEqual(providerThread.id, claudeThread);
    assert.isNull(providerThread.nativeThreadRef);
    // Neither Claude Code's session nor its conversation id is given to Pi.
    assert.notStrictEqual(providerThread.providerSessionId, "session:claude");
    assert.strictEqual(projection.thread.activeProviderThreadId, providerThread.id);
    assert.deepStrictEqual(
      projection.contextTransfers.map((transfer) => transfer.type),
      ["provider_handoff"],
    );
    // The program the account left has nothing more to run for this chat.
    assert.notInclude(
      projection.providerSessions
        .filter((session) => session.status === "ready")
        .map((session) => String(session.id)),
      "session:claude",
    );
  }).pipe(Effect.provide(layerTest())),
);

it.effect("keeps a chat on its own conversation while the program is the same", () =>
  Effect.gen(function* () {
    const claudeThread = yield* startOnClaude;
    yield* finish("first");
    yield* send("second");

    const { projection, providerThread } = yield* runFor("second");
    assert.strictEqual(providerThread.id, claudeThread);
    assert.strictEqual(providerThread.providerSessionId, "session:claude");
    assert.deepStrictEqual(projection.contextTransfers, []);
  }).pipe(Effect.provide(layerTest())),
);

it.effect("starts a message queued before the change in the new program", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const claudeThread = yield* startOnClaude;
    yield* send("second", true);
    assert.strictEqual((yield* runFor("second")).providerThread.id, claudeThread);

    program = pi;
    yield* finish("first");
    yield* orchestrator.dispatch({
      type: "queued-run.start",
      commandId: CommandId.make("start-second"),
      threadId,
      runId: (yield* runFor("second")).run.id,
    });

    const { projection, run, providerThread } = yield* runFor("second");
    assert.notStrictEqual(run.status, "queued");
    assert.strictEqual(providerThread.driver, pi);
    assert.isNull(providerThread.nativeThreadRef);
    assert.deepStrictEqual(
      projection.contextTransfers.map((transfer) => transfer.type),
      ["provider_handoff"],
    );
  }).pipe(Effect.provide(layerTest())),
);

/** A finished Claude Code turn whose prompt cache is still warm, which is when idle chats compact. */
const warmOnClaude = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  yield* startOnClaude;
  yield* finish("first");
  const { run, providerThread } = yield* runFor("first");
  const now = yield* DateTime.now;
  yield* projections.apply({
    id: EventId.make("claude:turn"),
    type: "provider-turn.updated",
    threadId,
    occurredAt: now,
    payload: {
      id: ProviderTurnId.make("provider-turn:claude"),
      providerThreadId: providerThread.id,
      nodeId: run.rootNodeId!,
      runAttemptId: null,
      nativeTurnRef: null,
      ordinal: 1,
      status: "completed",
      startedAt: now,
      completedAt: now,
      tokenUsage: {
        usedTokens: 250_000,
        promptCacheExpiresAt: DateTime.formatIso(DateTime.add(now, { minutes: 60 })),
        updatedAt: DateTime.formatIso(now),
      },
    },
  });
});

const compactIdle = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("compact"),
    threadId,
    messageId: MessageId.make("message:compact"),
    text: "/compact",
    attachments: [],
    idleCompaction: "beforeCacheExpires",
    modelSelection,
    dispatchMode: { type: "start_immediately" },
    createdBy: "system",
    creationSource: "server",
  });
  return (yield* read).runs.length;
});

it.effect("compacts an idle chat only while its account still runs Claude Code", () =>
  Effect.gen(function* () {
    yield* warmOnClaude;
    program = pi;
    assert.strictEqual(yield* compactIdle, 1);
  }).pipe(Effect.provide(layerTest())),
);

it.effect("compacts an idle chat whose account did not change", () =>
  Effect.gen(function* () {
    yield* warmOnClaude;
    assert.strictEqual(yield* compactIdle, 2);
  }).pipe(Effect.provide(layerTest())),
);
