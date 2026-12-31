import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderTurn,
} from "@meshrouter/contracts/orchestrationV2";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as IdAllocator from "@meshrouter/provider-core/server/IdAllocator";
import type * as ProviderAdapter from "@meshrouter/provider-core/server/ProviderAdapter";
import * as ProviderContinuationRequests from "@meshrouter/provider-core/server/ProviderContinuationRequests";
import { checkpointWorkspace } from "@meshrouter/provider-testing/replayWorkspace";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as NodeServices from "@effect/platform-node/NodeServices";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as ProviderContinuationService from "./ProviderContinuationService.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import {
  makeRun,
  makeThread,
  runEvent,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";

it.effect("idle sweeps skip SQL until the next wake time or a relevant event", () =>
  Effect.gen(function* () {
    const startMs = Date.parse("2026-07-01T09:00:00.000Z");
    yield* TestClock.setTime(startMs);
    const startAt = DateTime.makeUnsafe(startMs);
    const queries = yield* Queue.unbounded<number>();
    const settings = {
      autoResumeLimitedThreads: true,
      snoozeLimitedThreads: false,
    };

    const databaseLayer = SqlitePersistence.layerMemory;
    const baseRuntime = ProviderReplayHarness.layerWithRegistry(
      { name: "usage-limit-recovery-worker" },
      ProviderAdapterRegistry.layerFromAdapters([]),
      { databaseLayer, runEffectWorker: false, settings },
    );
    const observedProjectionStore = Layer.effect(
      ProjectionStore.ProjectionStoreV2,
      Effect.gen(function* () {
        const store = yield* ProjectionStore.ProjectionStoreV2;
        return ProjectionStore.ProjectionStoreV2.of({
          ...store,
          getLimitRecoveryCandidates: (now) =>
            Clock.currentTimeMillis.pipe(
              Effect.flatMap((nowMs) => Queue.offer(queries, nowMs - startMs)),
              Effect.andThen(store.getLimitRecoveryCandidates(now)),
            ),
        });
      }),
    ).pipe(Layer.provide(baseRuntime));

    const workerDeps = Layer.mergeAll(
      baseRuntime,
      observedProjectionStore,
      Scheduler.layer,
      ServerSettings.layerTest(settings),
    );

    const threadId = ThreadId.make("thread:limit-recovery-idle-sweep");
    const armedRunId = RunId.make("run:limit-recovery-armed");
    const failedRunId = RunId.make("run:limit-recovery-failed");

    yield* Effect.gen(function* () {
      const sink = yield* EventSink.EventSinkV2;
      // Seed one armed thread whose resetAt is 60s ahead so SQLite reports a 60s wake time.
      const thread = makeThread(threadId, startAt, {
        limitRecovery: {
          runId: armedRunId,
          resetAt: DateTime.formatIso(DateTime.makeUnsafe(startMs + 60_000)),
          autoResume: true,
        },
      });
      yield* sink.write({
        events: [
          threadCreatedEvent("event:limit-sweep:thread", thread, startAt),
          runEvent(
            "event:limit-sweep:armed-run",
            "run.created",
            makeRun(threadId, armedRunId, startAt, {
              status: "completed",
              completedAt: startAt,
            }),
            startAt,
          ),
        ],
      });

      yield* Layer.build(UsageLimitRecoveryWorker.layer);

      assert.equal(yield* Queue.take(queries), 0);
      // Eleven idle ticks before the recorded wake time, then the wake tick itself.
      yield* TestClock.adjust("60 seconds");
      assert.equal(yield* Queue.take(queries), 60_000);

      const streamingEvent: OrchestrationV2DomainEvent = turnItemUpdatedEvent(
        "event:limit-sweep:assistant-delta",
        {
          id: TurnItemId.make("item:limit-sweep:assistant"),
          threadId,
          runId: armedRunId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "running",
          title: null,
          startedAt: DateTime.makeUnsafe(startMs + 60_000),
          completedAt: null,
          updatedAt: DateTime.makeUnsafe(startMs + 60_000),
          type: "assistant_message",
          messageId: MessageId.make("message:limit-sweep:assistant"),
          text: "working",
          streaming: true,
        },
        DateTime.makeUnsafe(startMs + 60_000),
      );
      yield* sink.write({ events: [streamingEvent] });
      yield* TestClock.adjust("30 seconds");

      const failedAt = DateTime.makeUnsafe(startMs + 90_000);
      yield* sink.write({
        events: [
          runEvent(
            "event:limit-sweep:failed-run",
            "run.updated",
            makeRun(threadId, failedRunId, failedAt, {
              ordinal: 2,
              status: "failed",
              completedAt: failedAt,
            }),
            failedAt,
          ),
        ],
      });
      yield* TestClock.adjust("5 seconds");
      // A streaming item does not wake the worker; the failed run does on the 95s tick.
      assert.equal(yield* Queue.take(queries), 95_000);
    }).pipe(Effect.provide(workerDeps));
  }),
);

it.effect(
  "records a Stop of a chat that reached its limit before its provider thread began",
  () => {
    const databaseLayer = SqlitePersistence.layerMemory;
    const stopLayer = ProviderReplayHarness.layerWithRegistry(
      { name: "usage-limit-early-stop" },
      ProviderAdapterRegistry.layerFromAdapters([]),
      { databaseLayer, runEffectWorker: false },
    );
    return Effect.gen(function* () {
      const at = yield* DateTime.now;
      const sink = yield* EventSink.EventSinkV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("thread:early-limit");
      const run = makeRun(threadId, RunId.make("run:early-limit"), at, {
        status: "failed",
        completedAt: at,
        rootNodeId: NodeId.make("node:early-limit"),
        providerThreadId: null,
      });
      yield* sink.write({
        events: [
          threadCreatedEvent("event:early-limit:thread", makeThread(threadId, at), at),
          runEvent("event:early-limit:run", "run.created", run, at),
        ],
      });
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("command:early-limit:stop"),
        threadId,
      });
      const { turnItems } = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(
        turnItems.map((item) => [item.type, item.runId]),
        [["run_interrupt_request", run.id]],
      );
    }).pipe(Effect.provide(stopLayer), Effect.scoped);
  },
);

const HOUR_MS = 60 * 60 * 1000;
const nowMs = Date.parse("2026-10-19T12:00:00.000Z");

const failedThread = (failedAgoMs: number, resetAgoMs: number) => {
  const failedAt = DateTime.makeUnsafe(nowMs - failedAgoMs);
  const candidate: ProjectionStore.ProjectionLimitRecoveryCandidate = {
    id: ThreadId.make("thread:limited"),
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - resetAgoMs)),
    latestRunId: RunId.make("run:limited"),
    latestRunCompletedAt: failedAt,
    updatedAt: failedAt,
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
  };
  return candidate;
};

describe("limitRecoveryCommand arming", () => {
  it("does not freshly arm a failure whose reset passed days ago", () => {
    const thread = failedThread(5 * 24 * HOUR_MS, 4 * 24 * HOUR_MS);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
    assert.isNull(limitRecoveryCommand(thread, true, nowMs, true));
  });

  it("still arms a failure whose reset only just passed", () => {
    const thread = failedThread(6 * HOUR_MS, HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it.effect.each([
    { cancel: "after its limit", cancelStatus: "failed", resumed: false },
    { cancel: "as its limit lands", cancelStatus: "cancel_requested", resumed: false },
    { cancel: "never", cancelStatus: null, resumed: true },
    { cancel: "never", cancelStatus: null, resumed: true, full: true },
    { cancel: "never", cancelStatus: null, resumed: true, full: "for a linked computer" },
    { cancel: "never", cancelStatus: null, resumed: true, handover: "helper" },
    { cancel: "never", cancelStatus: null, resumed: true, handover: "lead" },
    { cancel: "never", cancelStatus: null, resumed: true, handover: "empty" },
    { cancel: "never", cancelStatus: null, resumed: true, handover: "all-full" },
    { cancel: "never", cancelStatus: null, resumed: true, handover: "restart" },
    { cancel: "never", cancelStatus: null, resumed: true, handover: "lead-waits" },
    { cancel: "never", cancelStatus: null, resumed: true, handover: "lead-not-allowed" },
    // The lead waits for its helper's handover, which then can no longer happen.
    { cancel: "never", cancelStatus: null, resumed: false, handover: "ends: spare fills up" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "ends: spare disallowed" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "ends: set to wait" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "ends: limit resets" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "ends: helper stopped" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "ends: job stopped" },
    // The lead's agent launched a chat of its own, and that one reached the limit.
    { cancel: "never", cancelStatus: null, resumed: false, handover: "launched: stopped" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "launched: stopped, waits" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "launched: job full" },
    // Paid accounts report no usage, so nothing but the chat itself says that they ran out.
    { cancel: "never", cancelStatus: null, resumed: false, handover: "paid accounts" },
    // Nothing had room when the helper reached its limit, and it is not to resume by itself.
    { cancel: "never", cancelStatus: null, resumed: false, handover: "no room: job stopped" },
    { cancel: "never", cancelStatus: null, resumed: false, handover: "no room: lead stopped" },
  ] as const)(
    "usage recovery (cancel: $cancel, full job: $full, handover: $handover)",
    ({ cancel, cancelStatus, resumed, ...options }) =>
      Effect.gen(function* () {
        const driver = ProviderDriverKind.make("claudeAgent");
        const instanceId = ProviderInstanceId.make("claudeAgent");
        const modelSelection = { instanceId, model: "claude-test" };
        const handover = "handover" in options ? options.handover : undefined;
        const ends = handover?.startsWith("ends: ") === true;
        const launched = handover?.startsWith("launched: ") === true;
        const noRoom = handover?.startsWith("no room: ") === true;
        const paid = handover === "paid accounts";
        const cwd = yield* checkpointWorkspace("task-cancel-usage-limit");
        let limitInFlight: Effect.Effect<void> = Effect.void;
        const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
        const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
          instanceId,
          driver,
          model: modelSelection.model,
          cwd,
          capabilities: ClaudeProviderCapabilities,
          turns,
          onInterrupt: ({ providerThread, providerTurnId }) =>
            Effect.suspend(() => {
              if (!ends && !launched && !noRoom) return limitInFlight;
              // As a provider does: the stopped turn ends.
              const { turn, events } = turns.findLast(
                (entry) => entry.turn.providerThread.id === providerThread.id,
              )!;
              return Queue.offer(events, {
                type: "turn.terminal",
                driver,
                providerThreadId: providerThread.id,
                providerTurnId,
                runOrdinal: turn.runOrdinal,
                threadDisposition: "reusable",
                status: "interrupted",
                failure: null,
              });
            }),
        });
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const data =
          handover === "restart"
            ? yield* fs.makeTempDirectoryScoped({ prefix: "handover-db-" })
            : undefined;
        const databaseLayer =
          data === undefined
            ? undefined
            : SqlitePersistence.layerFromPath(path.join(data, "state.sqlite")).pipe(
                Layer.provide(NodeServices.layer),
              );
        const fullAccount = ProviderInstanceId.make("full-account");
        const spareAccount = ProviderInstanceId.make("spare-account");
        const thirdAccount = ProviderInstanceId.make("third-account");
        const others = (paid ? [spareAccount, fullAccount, thirdAccount] : [spareAccount]).map(
          (id) =>
            McpToolkitSupport.makeScriptedProviderAdapter({
              instanceId: id,
              driver,
              model: modelSelection.model,
              cwd,
              capabilities: ClaudeProviderCapabilities,
              turns,
            }),
        );
        let spareUsed = handover === "all-full" || noRoom ? 100 : 10;
        const registry = Layer.effect(
          ProviderRegistry.ProviderRegistry,
          Effect.gen(function* () {
            const empty = yield* ProviderRegistry.ProviderRegistry;
            const now = yield* DateTime.now;
            const checkedAt = DateTime.formatIso(now);
            const resetsAt = DateTime.formatIso(DateTime.add(now, { hours: 1 }));
            const account = (id: typeof instanceId, usedPercent: number): ServerProvider => ({
              instanceId: id,
              displayName: id,
              driver,
              enabled: true,
              installed: true,
              status: "ready",
              auth: { status: "authenticated", ...(paid ? { type: "apiKey" } : {}) },
              checkedAt,
              version: null,
              models: [
                {
                  slug: modelSelection.model,
                  name: modelSelection.model,
                  isCustom: false,
                  capabilities: {
                    optionDescriptors: [
                      {
                        id: "effort",
                        label: "Effort",
                        type: "select",
                        options: [
                          { id: "low", label: "Low" },
                          { id: "high", label: "High", isDefault: true },
                        ],
                      },
                    ],
                  },
                },
              ],
              skills: [],
              slashCommands: [],
              ...(paid
                ? {}
                : {
                    usageLimits: {
                      checkedAt,
                      windows: [
                        {
                          id: "five_hour",
                          kind: "session",
                          label: "Session",
                          usedPercent,
                          resetsAt,
                        },
                      ],
                    },
                  }),
            });
            return {
              ...empty,
              getProviders: Effect.sync(() => [
                account(fullAccount, 100),
                account(spareAccount, spareUsed),
                ...(paid ? [account(thirdAccount, 10)] : []),
              ]),
            };
          }),
        ).pipe(Layer.provide(ProviderRegistry.layerEmpty));
        const sweeps = new Map<string, Effect.Effect<void>>();
        // Only where the lead waits does a helper's result have to reach it.
        const leadWaits = handover === "lead-waits" || handover === "lead-not-allowed";
        const wakes = leadWaits ? ProviderContinuationRequests.layer : undefined;
        const base = McpToolkitSupport.makeMcpTestBaseLayer({
          prefix: "mesh-task-cancel-usage-limit-",
          name: "task-cancel-usage-limit",
          adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([adapter, ...others]),
          providerRegistry: registry,
          ...(wakes === undefined ? {} : { continuationRequests: wakes }),
          ...(databaseLayer === undefined ? {} : { databaseLayer }),
          settingsLayer: ServerSettings.layerTest({
            promptSuggestionsEnabled: false,
            responseStreamingMode: "turn",
            autoResumeLimitedThreads: !ends && handover !== "launched: job full",
            ...(handover === undefined ||
            handover === "lead-waits" ||
            handover === "launched: stopped, waits"
              ? {}
              : {
                  usageLimitRecoveryMode: "handover" as const,
                  ...(paid
                    ? { usageLimitHandoverPaidAccounts: [fullAccount, spareAccount, thirdAccount] }
                    : {}),
                  usageLimitHandoverAccounts:
                    handover === "empty"
                      ? []
                      : handover === "lead-not-allowed"
                        ? [fullAccount]
                        : [fullAccount, spareAccount, ...(paid ? [thirdAccount] : [])],
                }),
            ...("full" in options ? { maxRunningHelpers: 1 } : {}),
          }).pipe(Layer.orDie),
          environmentDescriptor: descriptorOf(
            EnvironmentId.make("environment:task-cancel-limit"),
            "Task Cancel Limit",
          ),
        });
        const layerTest = Layer.merge(
          OrchestratorMcpService.layer,
          UsageLimitRecoveryWorker.layer.pipe(
            Layer.provide(
              Layer.succeed(Scheduler.Scheduler, {
                register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
                  Effect.gen(function* () {
                    const context = yield* Effect.context<R>();
                    sweeps.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
                  }),
              }),
            ),
          ),
        ).pipe(Layer.provideMerge(Layer.merge(base, registry)));
        const withWakes =
          wakes === undefined
            ? layerTest
            : ProviderContinuationService.layer.pipe(
                Layer.provide(Layer.mergeAll(IdAllocator.layer, EffectOutbox.layer, wakes)),
                Layer.provideMerge(layerTest),
              );

        // What the lead records for its one helper.
        const helperTask = Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const { subagents } = yield* orchestrator.getThreadProjection(
            ThreadId.make("thread:task-cancel-limit-parent"),
          );
          return subagents.map((item) => item.status);
        });
        const finishTurn = (
          entry: McpToolkitSupport.ScriptedStartedTurn,
          providerTurn: OrchestrationV2ProviderTurn,
          completedAt: DateTime.Utc,
        ) =>
          Effect.forEach(
            [
              {
                type: "provider_turn.updated",
                driver,
                providerTurn: { ...providerTurn, status: "completed", completedAt },
              },
              {
                type: "turn.terminal",
                driver,
                providerThreadId: providerTurn.providerThreadId,
                providerTurnId: providerTurn.id,
                runOrdinal: entry.turn.runOrdinal,
                status: "completed",
                failure: null,
                threadDisposition: "reusable",
              },
            ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
            (event) => Queue.offer(entry.events, event),
            { discard: true },
          );
        const limitTurn = (
          entry: McpToolkitSupport.ScriptedStartedTurn,
          providerTurn: OrchestrationV2ProviderTurn,
          now: DateTime.Utc,
          resetAt: DateTime.Utc | null = DateTime.add(now, { minutes: 1 }),
        ) =>
          Effect.forEach(
            [
              {
                type: "provider_turn.updated",
                driver,
                providerTurn: { ...providerTurn, status: "failed", completedAt: now },
              },
              {
                type: "turn.terminal",
                driver,
                providerThreadId: providerTurn.providerThreadId,
                providerTurnId: providerTurn.id,
                runOrdinal: entry.turn.runOrdinal,
                failureItemOrdinal: entry.turn.runOrdinal,
                status: "failed",
                failure: {
                  class: "usage_limit",
                  message: "Claude usage limit reached.",
                  code: null,
                  retryable: null,
                  resetAt: resetAt === null ? null : DateTime.formatIso(resetAt),
                },
                threadDisposition: "reusable",
              },
            ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
            (event) => Queue.offer(entry.events, event),
            { discard: true },
          );
        // The handed-over run answers, and the lead's task takes that answer.
        const answerHandover = Effect.fnUntraced(function* (threadId: ThreadId) {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const eventSink = yield* EventSink.EventSinkV2;
          const projection = yield* orchestrator.getThreadProjection(threadId);
          const run = projection.runs[1]!;
          const next = turns.find(({ turn }) => turn.runId === run.id)!;
          const providerTurn = projection.providerTurns.find(
            (turn) => turn.runAttemptId === run.activeAttemptId,
          )!;
          const answered = yield* orchestrator
            .streamDomainEventsFrom(yield* eventSink.latestSequence())
            .pipe(
              Stream.filter(
                (event) =>
                  event.type === "run.updated" &&
                  event.payload.id === run.id &&
                  event.payload.status === "completed",
              ),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkScoped,
            );
          yield* finishTurn(next, providerTurn, yield* DateTime.now);
          yield* Fiber.join(answered);
          yield* worker.drain();
          assert.deepEqual(yield* helperTask, ["completed"]);
        });

        const restart = yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const eventSink = yield* EventSink.EventSinkV2;
          const parentThreadId = ThreadId.make("thread:task-cancel-limit-parent");
          // Read the cursor before forking: `streamDomainEvents` reads it only once the fiber
          // runs, so an event committed in between would be missed and the join would hang.
          const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
            eventSink
              .latestSequence()
              .pipe(
                Effect.flatMap((afterSequence) =>
                  orchestrator
                    .streamDomainEventsFrom(afterSequence)
                    .pipe(
                      Stream.filter(predicate),
                      Stream.take(1),
                      Stream.runDrain,
                      Effect.forkScoped,
                    ),
                ),
              );
          const turnRunning = () =>
            watch(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            );
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("create-parent"),
            threadId: parentThreadId,
            projectId: ProjectId.make("project:task-cancel-limit"),
            title: "Parent",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });
          const parentRunning = yield* turnRunning();
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("start-parent"),
            threadId: parentThreadId,
            messageId: MessageId.make("message:start-parent"),
            text: "Delegate a review",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Fiber.join(parentRunning);
          const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
          const childRunning = yield* turnRunning();
          const delegation = {
            type: "delegated_task.request",
            commandId: CommandId.make("delegate"),
            parentThreadId,
            parentRunId: parentRun.id,
            parentNodeId: parentRun.rootNodeId!,
            task: "Review the change",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            completionWake: handover === "lead" ? "settled_only" : "always",
            createdBy: "agent",
            creationSource: "mcp",
          } as const;
          yield* orchestrator.dispatch(delegation);
          yield* worker.drain();
          yield* Fiber.join(childRunning);
          const task = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0]!;
          const childThreadId = task.childThreadId!;
          const limitedThreadId = handover === "lead" || leadWaits ? parentThreadId : childThreadId;
          const child = turns.find((entry) => entry.turn.threadId === limitedThreadId)!;
          const childTurn = (yield* orchestrator.getThreadProjection(limitedThreadId))
            .providerTurns[0]!;
          const sweep = Effect.andThen(
            Effect.suspend(() => sweeps.get("usage-limit-recovery")!),
            worker.drain(),
          );
          const scope: McpInvocationScope = {
            environmentId: EnvironmentId.make("environment:task-cancel-limit"),
            requestNamespace: "provider-session:task-cancel-limit",
            thread: {
              threadId: parentThreadId,
              providerSessionId: "provider-session:task-cancel-limit",
              providerInstanceId: instanceId,
            },
            client: undefined,
            capabilities: new Set(["orchestration"]),
            issuedAt: 1,
          };
          const cancelTask = Effect.gen(function* () {
            const result = yield* service.cancelTask(scope, {
              taskId: task.id,
              clientRequestId: "cancel-task",
            });
            yield* worker.drain();
            return result.status;
          });
          const settings = yield* ServerSettings.ServerSettingsService;
          const stop = Effect.fnUntraced(function* (threadId: ThreadId, wholeJob: boolean) {
            yield* orchestrator.dispatch({
              type: "thread.stop",
              commandId: CommandId.make("stop"),
              threadId,
              ...(wholeJob ? { wholeJob } : {}),
            });
            yield* worker.drain();
          });
          if (launched) {
            const launchedId = ThreadId.make("thread:task-cancel-limit-launched");
            yield* orchestrator.dispatch({
              type: "thread.create",
              commandId: CommandId.make("create-launched"),
              threadId: launchedId,
              projectId: ProjectId.make("project:task-cancel-limit"),
              title: "Launched",
              modelSelection: { ...modelSelection, options: [{ id: "effort", value: "low" }] },
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: null,
              worktreePath: cwd,
              launchedFrom: { threadId: parentThreadId },
              createdBy: "agent",
              creationSource: "mcp",
            });
            const launchedRunning = yield* turnRunning();
            yield* orchestrator.dispatch({
              type: "message.dispatch",
              commandId: CommandId.make("start-launched"),
              threadId: launchedId,
              messageId: MessageId.make("message:start-launched"),
              text: "Work alone",
              attachments: [],
              dispatchMode: { type: "start_immediately" },
              createdBy: "agent",
              creationSource: "mcp",
            });
            yield* worker.drain();
            yield* Fiber.join(launchedRunning);
            const entry = turns.find(({ turn }) => turn.threadId === launchedId)!;
            const read = Effect.suspend(() => orchestrator.getThreadProjection(launchedId));
            const failed = yield* watch(
              (event) =>
                event.type === "run.updated" &&
                event.payload.id === entry.turn.runId &&
                event.payload.status === "failed",
            );
            yield* limitTurn(entry, (yield* read).providerTurns[0]!, yield* DateTime.now);
            yield* Fiber.join(failed);
            yield* worker.drain();
            if (handover === "launched: job full") {
              // The delegated helper still runs and takes the only place.
              yield* settings.updateSettings({ maxRunningHelpers: 1 });
              yield* sweep;
              assert.lengthOf((yield* read).runs, 1);
              yield* settings.updateSettings({ maxRunningHelpers: 2 });
              // A job that is being stopped takes no handover either.
              yield* Effect.acquireUseRelease(
                orchestrator.helperPlaces.beginJobStop(parentThreadId),
                () => sweep,
                (release) => release,
              );
              assert.lengthOf((yield* read).runs, 1);
              yield* settings.updateSettings({ maxRunningHelpers: 3 });
              yield* sweep;
              const { runs } = yield* read;
              assert.lengthOf(runs, 2);
              assert.equal(runs[1]?.providerInstanceId, spareAccount);
              // The other account has the same effort levels, so the chat keeps its own.
              assert.deepEqual(runs[1]?.modelSelection.options, [{ id: "effort", value: "low" }]);
              return;
            }
            // Armed to resume by itself at the reset.
            if (handover === "launched: stopped, waits") yield* sweep;
            assert.include(
              yield* orchestrator.helperPlaces.localWorkingMembers(parentThreadId),
              launchedId,
            );
            yield* stop(parentThreadId, true);
            yield* TestClock.adjust("2 minutes");
            yield* sweep;
            yield* sweep;
            const after = yield* read;
            assert.lengthOf(after.runs, 1);
            assert.isTrue(after.turnItems.some((item) => item.type === "run_interrupt_request"));
            assert.notEqual(after.thread.limitRecovery?.autoResume, true);
            return;
          }
          const now = yield* DateTime.now;
          const childFailed = yield* watch(
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === child.turn.runId &&
              event.payload.status === "failed",
          );
          const hitLimit = limitTurn(child, childTurn, now);
          let cancelled: string | null = null;
          if (cancel === "as its limit lands") {
            limitInFlight = hitLimit;
            cancelled = yield* cancelTask;
          } else {
            yield* hitLimit;
          }
          yield* Fiber.join(childFailed);
          yield* worker.drain();
          if (handover === "lead" || handover === "helper" || handover === "restart") {
            if (handover === "lead") {
              yield* sweep;
              assert.lengthOf((yield* orchestrator.getThreadProjection(parentThreadId)).runs, 1);
              assert.include(
                ["running", "waiting"],
                (yield* orchestrator.getThreadProjection(childThreadId)).runs[0]?.status,
              );
              // Even asked directly, the lead stays put while its helper is still writing.
              assert.isFalse(
                yield* orchestrator.handoverLimitedRun({
                  threadId: parentThreadId,
                  runId: child.turn.runId,
                  modelSelection: { ...modelSelection, instanceId: spareAccount },
                  label: spareAccount,
                }),
              );
              const helper = turns.find((entry) => entry.turn.threadId === childThreadId)!;
              const helperTurn = (yield* orchestrator.getThreadProjection(childThreadId))
                .providerTurns[0]!;
              const helperDone = yield* watch(
                (event) =>
                  event.type === "run.updated" &&
                  event.payload.id === helper.turn.runId &&
                  event.payload.status === "completed",
              );
              yield* finishTurn(helper, helperTurn, now);
              yield* Fiber.join(helperDone);
              yield* worker.drain();
            }
            // A busy scheduler or a restarted worker can replay the same decision.
            const runId = child.turn.runId;
            const candidate = {
              threadId: limitedThreadId,
              runId,
              modelSelection: { ...modelSelection, instanceId: spareAccount },
              label: spareAccount,
            };
            // Not told "failed": the helper is about to carry on.
            if (handover !== "lead") assert.notInclude(yield* helperTask, "failed");
            const nextRunning = yield* turnRunning();
            if (handover === "helper") yield* sweep;
            const results = yield* Effect.all(
              [
                orchestrator.handoverLimitedRun(candidate),
                orchestrator.handoverLimitedRun(candidate),
              ],
              { concurrency: "unbounded" },
            );
            assert.deepEqual(results.toSorted(), [false, handover !== "helper"]);
            if (handover === "restart") return candidate;
            yield* sweep;
            const after = yield* orchestrator.getThreadProjection(limitedThreadId);
            assert.equal(after.thread.providerInstanceId, spareAccount);
            assert.equal(after.thread.worktreePath, cwd);
            assert.lengthOf(after.runs, 2);
            assert.equal(after.runs[1]?.manualContinuationOfRunId, runId);
            assert.match(after.messages.at(-1)?.text ?? "", /Continuing on another account/);
            assert.match(after.messages.at(-1)?.text ?? "", /Changed files/);
            assert.match(
              turns.find(({ turn }) => turn.runId === after.runs[1]?.id)?.turn.message.text ?? "",
              /Changed files/,
            );
            if (handover === "lead") {
              assert.match(after.messages.at(-1)?.text ?? "", /helper completed: /);
            } else {
              assert.notInclude(yield* helperTask, "failed");
              yield* Fiber.join(nextRunning);
              yield* answerHandover(limitedThreadId);
            }
            return;
          }
          if (paid) {
            const read = Effect.suspend(() => orchestrator.getThreadProjection(childThreadId));
            const accounts = Effect.map(read, ({ runs }) =>
              runs.map((run) => run.providerInstanceId),
            );
            const tried = [fullAccount, spareAccount, thirdAccount];
            for (const [index, account] of tried.entries()) {
              assert.deepEqual(yield* helperTask, ["running"]);
              const running = yield* turnRunning();
              yield* sweep;
              yield* Fiber.join(running);
              const run = (yield* read).runs.at(-1)!;
              assert.equal(run.providerInstanceId, account);
              const failed = yield* watch(
                (event) =>
                  event.type === "run.updated" &&
                  event.payload.id === run.id &&
                  event.payload.status === "failed",
              );
              const failedAt = yield* DateTime.now;
              yield* limitTurn(
                turns.find(({ turn }) => turn.runId === run.id)!,
                (yield* read).providerTurns.find(
                  (turn) => turn.runAttemptId === run.activeAttemptId,
                )!,
                failedAt,
                // An API key's limit names no reset. A gateway's can pass while the next one works.
                index === 0 ? DateTime.add(failedAt, { seconds: 7 }) : null,
              );
              yield* Fiber.join(failed);
              yield* worker.drain();
              // Days apart, so the chat still waits on the last limit when the first is over a week
              // old. The first limit resets in seconds, and a sweep has to act before that.
              yield* TestClock.adjust(index === 0 ? "5 seconds" : "6 days");
            }
            // Each account had its turn, so the lead hears of it and nothing more is billed.
            assert.deepEqual(yield* helperTask, ["failed"]);
            // 12, 14.5, 16 and 23 days after the first account ran out.
            const waits = ["5 seconds", "60 hours", "36 hours", "7 days"] as const;
            for (const [index, wait] of waits.entries()) {
              yield* TestClock.adjust(wait);
              yield* settings.updateSettings({ promptSuggestionsEnabled: index % 2 === 0 });
              yield* sweep;
              assert.deepEqual(yield* accounts, [instanceId, ...tried]);
              assert.deepEqual(yield* helperTask, ["failed"]);
            }

            // A person chooses the first account again and it works, so the chat may go back to it.
            const chooses = Effect.fnUntraced(function* (account: ProviderInstanceId) {
              const running = yield* turnRunning();
              yield* orchestrator.dispatch({
                type: "message.dispatch",
                commandId: CommandId.make(`choose-${account}`),
                threadId: childThreadId,
                messageId: MessageId.make(`message:choose-${account}`),
                text: "Carry on",
                attachments: [],
                modelSelection: { ...modelSelection, instanceId: account },
                dispatchMode: { type: "start_immediately" },
                createdBy: "user",
                creationSource: "web",
              });
              yield* worker.drain();
              yield* Fiber.join(running);
              const run = (yield* read).runs.at(-1)!;
              assert.equal(run.providerInstanceId, account);
              const ended = yield* watch(
                (event) =>
                  event.type === "run.updated" &&
                  event.payload.id === run.id &&
                  (event.payload.status === "completed" || event.payload.status === "failed"),
              );
              return {
                entry: turns.find(({ turn }) => turn.runId === run.id)!,
                providerTurn: (yield* read).providerTurns.find(
                  (turn) => turn.runAttemptId === run.activeAttemptId,
                )!,
                ended,
              };
            });
            const worked = yield* chooses(fullAccount);
            yield* finishTurn(worked.entry, worked.providerTurn, yield* DateTime.now);
            yield* Fiber.join(worked.ended);
            yield* worker.drain();
            const out = yield* chooses(spareAccount);
            yield* limitTurn(out.entry, out.providerTurn, yield* DateTime.now, null);
            yield* Fiber.join(out.ended);
            yield* worker.drain();
            const back = yield* turnRunning();
            yield* sweep;
            yield* Fiber.join(back);
            assert.deepEqual(yield* accounts, [
              instanceId,
              ...tried,
              fullAccount,
              spareAccount,
              fullAccount,
            ]);
            return;
          }
          if (noRoom) {
            const childChat = Effect.suspend(() => orchestrator.getThreadProjection(childThreadId));
            assert.deepEqual(yield* helperTask, ["failed"]);
            yield* orchestrator.dispatch({
              type: "thread.metadata.update",
              commandId: CommandId.make("resume-off"),
              threadId: childThreadId,
              limitRecovery: {
                runId: child.turn.runId,
                resetAt: DateTime.formatIso(DateTime.add(now, { minutes: 1 })),
                autoResume: false,
                snooze: false,
              },
            });
            assert.equal((yield* childChat).thread.limitRecovery?.autoResume, false);
            yield* stop(parentThreadId, handover === "no room: job stopped");
            assert.isTrue(
              (yield* childChat).turnItems.some((item) => item.type === "run_interrupt_request"),
            );
            spareUsed = 10;
            yield* settings.updateSettings({ promptSuggestionsEnabled: true });
            yield* TestClock.adjust("5 seconds");
            yield* sweep;
            assert.lengthOf((yield* childChat).runs, 1);
            return;
          }
          if (ends) {
            assert.notInclude(yield* helperTask, "failed");
            if (handover === "ends: spare fills up") spareUsed = 100;
            else if (handover === "ends: spare disallowed") {
              yield* settings.updateSettings({ usageLimitHandoverAccounts: [fullAccount] });
            } else if (handover === "ends: set to wait") {
              yield* settings.updateSettings({ usageLimitRecoveryMode: "wait" });
            } else if (handover === "ends: limit resets") {
              // The computer slept through the reset.
              yield* TestClock.adjust("2 minutes");
            } else {
              const wholeJob = handover === "ends: job stopped";
              yield* stop(wholeJob ? parentThreadId : childThreadId, wholeJob);
            }
            yield* sweep;
            // The lead hears of it once, and the helper stays where it was.
            assert.deepEqual(yield* helperTask, ["failed"]);
            yield* sweep;
            assert.lengthOf((yield* orchestrator.getThreadProjection(childThreadId)).runs, 1);
            assert.deepEqual(orchestrator.handoverWaits.threadIds(), []);
            return;
          }
          if (leadWaits) {
            yield* sweep;
            const reset = DateTime.add(now, { minutes: 1 });
            const lead = Effect.suspend(() => orchestrator.getThreadProjection(parentThreadId));
            // The spare account has room, but nobody allowed it.
            const assertNoHandover = Effect.fnUntraced(function* () {
              const latest = (yield* lead).runs.at(-1)!;
              assert.isFalse(
                yield* orchestrator.handoverLimitedRun({
                  threadId: parentThreadId,
                  runId: latest.id,
                  modelSelection: { ...modelSelection, instanceId: spareAccount },
                  label: spareAccount,
                }),
              );
              assert.equal((yield* lead).thread.providerInstanceId, instanceId);
            });
            yield* assertNoHandover();
            // The helper finishes while the lead waits, and its result goes to the lead.
            const helper = turns.find((entry) => entry.turn.threadId === childThreadId)!;
            const helperTurn = (yield* orchestrator.getThreadProjection(childThreadId))
              .providerTurns[0]!;
            const woken = yield* watch(
              (event) => event.type === "run.created" && event.threadId === parentThreadId,
            );
            const wokenTurn = yield* turnRunning();
            yield* finishTurn(helper, helperTurn, now);
            yield* Fiber.join(woken);
            yield* worker.drain();
            yield* Fiber.join(wokenTurn);
            // That wake runs on the account that is still out, so it is refused too.
            const wake = (yield* lead).runs[1]!;
            assert.equal(wake.providerInstanceId, instanceId);
            const wakeFailed = yield* watch(
              (event) =>
                event.type === "run.updated" &&
                event.payload.id === wake.id &&
                event.payload.status === "failed",
            );
            yield* limitTurn(
              turns.find(({ turn }) => turn.runId === wake.id)!,
              (yield* lead).providerTurns.find(
                (turn) => turn.runAttemptId === wake.activeAttemptId,
              )!,
              yield* DateTime.now,
              reset,
            );
            yield* Fiber.join(wakeFailed);
            yield* worker.drain();
            yield* assertNoHandover();
            // No retry loop: nothing more starts until the reset.
            yield* sweep;
            yield* TestClock.adjust("59 seconds");
            yield* sweep;
            assert.lengthOf((yield* lead).runs, 2);
            yield* TestClock.adjust("1 second");
            const resumedRunning = yield* turnRunning();
            yield* sweep;
            yield* Fiber.join(resumedRunning);
            const after = yield* lead;
            assert.lengthOf(after.runs, 3);
            const resumed = after.runs[2]!;
            assert.equal(resumed.providerInstanceId, instanceId);
            // The same chat on the same account, so it still holds the helper's result.
            assert.equal(resumed.providerThreadId, after.runs[0]!.providerThreadId);
            assert.lengthOf(after.messages, 3);
            const said = (runId: string) =>
              after.messages.find((message) => message.runId === runId)?.text;
            assert.equal(said(after.runs[0]!.id), "Delegate a review");
            assert.include(said(wake.id), task.childThreadId!);
            assert.equal(said(resumed.id), "Continue where you left off.");
            const resumedDone = yield* watch(
              (event) =>
                event.type === "run.updated" &&
                event.payload.id === resumed.id &&
                event.payload.status === "completed",
            );
            yield* finishTurn(
              turns.find(({ turn }) => turn.runId === resumed.id)!,
              after.providerTurns.find((turn) => turn.runAttemptId === resumed.activeAttemptId)!,
              yield* DateTime.now,
            );
            yield* Fiber.join(resumedDone);
            yield* worker.drain();
            yield* sweep;
            assert.lengthOf((yield* lead).runs, 3);
            assert.deepEqual(yield* helperTask, ["completed"]);
            return;
          }
          yield* sweep;
          if (cancel === "after its limit") cancelled = yield* cancelTask;
          if ("full" in options) {
            // Another helper takes the job's only place, so the resume waits for it.
            const linked = options.full !== true;
            // A helper starting on a linked computer holds a place no event here will free.
            const release = linked
              ? yield* orchestrator.helperPlaces.hold("starting-elsewhere", parentThreadId)
              : Effect.void;
            if (!linked) {
              yield* orchestrator.dispatch({
                ...delegation,
                commandId: CommandId.make("takes-the-place"),
              });
            }
            yield* TestClock.adjust("1 minute");
            // Not drained: its turn has not started, and it holds the place already.
            const sweepOnly = Effect.suspend(() => sweeps.get("usage-limit-recovery")!);
            yield* sweepOnly;
            yield* sweepOnly;
            const waiting = yield* orchestrator.getThreadProjection(childThreadId);
            assert.lengthOf(waiting.runs, 1);
            if (linked) {
              // That start failed.
              yield* release;
            } else {
              const { subagents } = yield* orchestrator.getThreadProjection(parentThreadId);
              yield* service.cancelTask(scope, {
                taskId: subagents.find((item) => item.id !== task.id)!.id,
                clientRequestId: "free-the-place",
              });
              yield* worker.drain();
            }
          } else if (cancel === "never") {
            const sibling = { ...delegation, commandId: CommandId.make("waiting-sibling") };
            yield* orchestrator.dispatch(sibling);
            const siblings = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents;
            const parked = yield* Deferred.make<void>();
            const start = yield* worker
              .runOnce({
                launchSlot: { capacity: 1, release: Deferred.succeed(parked, undefined) },
              })
              .pipe(Effect.forkScoped);
            yield* Deferred.await(parked);
            yield* TestClock.adjust("59 seconds");
            yield* orchestrator.dispatch(sibling);
            assert.deepEqual(
              (yield* orchestrator.getThreadProjection(parentThreadId)).subagents.map(
                (item) => item.id,
              ),
              siblings.map((item) => item.id),
            );
            assert.lengthOf(turns, 2);
            yield* service.cancelTask(scope, {
              taskId: siblings.find((item) => item.id !== task.id)!.id,
              clientRequestId: "cancel-waiting",
            });
            yield* Fiber.join(start);
            yield* TestClock.adjust("1 second");
            assert.lengthOf(turns, 2);
          }
          assert.equal(cancelled, cancelStatus);
          if (cancel !== "never") yield* TestClock.adjust("1 minute");
          yield* sweep;
          const childAfter = yield* orchestrator.getThreadProjection(childThreadId);
          assert.deepEqual(
            childAfter.messages.flatMap((message) =>
              message.role === "user" ? [message.text] : [],
            ),
            resumed ? ["Review the change", "Continue where you left off."] : ["Review the change"],
          );
        }).pipe(Effect.provide(withWakes), Effect.scoped);
        if (restart !== undefined) {
          yield* Effect.gen(function* () {
            const orchestrator = yield* Orchestrator.OrchestratorV2;
            const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
            assert.isFalse(yield* orchestrator.handoverLimitedRun(restart));
            assert.notInclude(yield* helperTask, "failed");
            const eventSink = yield* EventSink.EventSinkV2;
            const nextRunning = yield* orchestrator
              .streamDomainEventsFrom(yield* eventSink.latestSequence())
              .pipe(
                Stream.filter(
                  (event) =>
                    event.type === "provider-turn.updated" && event.payload.status === "running",
                ),
                Stream.take(1),
                Stream.runDrain,
                Effect.forkScoped,
              );
            yield* worker.drain();
            yield* Fiber.join(nextRunning);
            const after = yield* orchestrator.getThreadProjection(restart.threadId);
            assert.lengthOf(after.runs, 2);
            assert.equal(after.runs[1]?.providerInstanceId, spareAccount);
            assert.equal(
              turns.filter(
                ({ turn }) => turn.threadId === restart.threadId && turn.runId !== restart.runId,
              ).length,
              1,
            );
            yield* answerHandover(restart.threadId);
          }).pipe(Effect.provide(layerTest), Effect.scoped);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
