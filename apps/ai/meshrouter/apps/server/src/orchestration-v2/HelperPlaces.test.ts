import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, ServerSettingsPatch } from "@t3tools/contracts/settings";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeTurnItem } from "../../testkit/PersistenceFixtures.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.4" };
const projectId = ProjectId.make("project:helper-places");
const environmentId = EnvironmentId.make("environment:helper-places");
const farEnvironmentId = EnvironmentId.make("environment:far");
const lead = ThreadId.make("thread:lead");

const provider: ServerProvider = {
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-01T00:00:00.000Z",
  models: [{ slug: modelSelection.model, name: "Test", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
};

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "helper-places-test", version: "1.0.0" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "helper-places-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const agentIn = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
  environmentId,
  requestNamespace: `provider-session:${threadId}`,
  thread: {
    threadId,
    providerSessionId: `provider-session:${threadId}`,
    providerInstanceId: instanceId,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});

/** One server with the real tools and orchestrator, whose provider turns the test ends. */
const makeServer = Effect.fn("makeServer")(function* (limits: {
  readonly maxHelperDepth?: number;
  readonly maxRunningHelpers?: number;
}) {
  const cwd = yield* checkpointWorkspace("helper-places");
  const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
  const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId,
    driver,
    model: modelSelection.model,
    cwd,
    capabilities: CodexProviderCapabilities,
    turns,
  });
  const context = yield* Layer.build(
    Layer.mergeAll(
      McpHttpServer.layerOrchestratorToolkit,
      McpHttpServer.layerThreadToolkit,
      McpHttpServer.layerProjectRegistration,
    ).pipe(
      Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
      Layer.provide(ProviderRegistryMock.layer([provider])),
      Layer.provide(DocumentText.layer),
      Layer.provideMerge(
        McpToolkitSupport.makeMcpTestBaseLayer({
          prefix: "t3-helper-places-",
          name: "helper-places",
          adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
          settings: limits,
          environmentDescriptor: descriptorOf(environmentId, "Helper Places"),
        }),
      ),
    ),
  );
  return yield* Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const outbox = yield* EffectOutbox.EffectOutboxV2;
    const server = yield* McpServer.McpServer;
    const schedules = yield* ScheduledTaskService.ScheduledTaskService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    yield* projects.apply({
      sequence: 1,
      eventId: EventId.make("seed:project"),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: "2026-12-01T00:00:00.000Z",
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: "helper-places",
        workspaceRoot: cwd,
        defaultModelSelection: modelSelection,
        scripts: [],
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    });

    /** Waits for an event that `cause` leads to. */
    const until = <E, R>(
      matches: (event: OrchestrationV2DomainEvent) => boolean,
      cause: Effect.Effect<unknown, E, R>,
    ) =>
      Effect.gen(function* () {
        const afterSequence = yield* eventSink.latestSequence();
        const seen = yield* orchestrator
          .streamDomainEventsFrom(afterSequence)
          .pipe(Stream.filter(matches), Stream.take(1), Stream.runDrain, Effect.forkChild);
        yield* cause;
        yield* Fiber.join(seen);
      });
    const providerRuns = (threadId: ThreadId) => (event: OrchestrationV2DomainEvent) =>
      event.type === "provider-turn.updated" &&
      event.threadId === threadId &&
      event.payload.status === "running";
    const say = (threadId: ThreadId, text: string) =>
      orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`say:${threadId}:${text}`),
        threadId,
        messageId: MessageId.make(`message:${threadId}:${text}`),
        text,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
    /** A person's chat with its first turn running. */
    const startChat = Effect.fn("startChat")(function* (threadId: ThreadId) {
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`create:${threadId}`),
        threadId,
        projectId,
        title: "Lead",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      yield* until(
        providerRuns(threadId),
        say(threadId, "Lead the work").pipe(Effect.andThen(worker.drain())),
      );
    });
    /** Ends the thread's provider turn, as the provider reports it. */
    const endTurn = Effect.fn("endTurn")(function* (
      threadId: ThreadId,
      status: "completed" | "failed" = "completed",
    ) {
      const started = turns.findLast(({ turn }) => turn.threadId === threadId);
      assert.isDefined(started);
      const now = yield* DateTime.now;
      const providerTurn = (yield* orchestrator.getThreadProjection(
        threadId,
      )).providerTurns.findLast(({ status }) => status === "running");
      assert.isDefined(providerTurn);
      const events: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent> = [
        {
          type: "provider_turn.updated",
          driver,
          providerTurn: { ...providerTurn, status, completedAt: now },
        },
        {
          type: "turn.terminal",
          driver,
          providerThreadId: providerTurn.providerThreadId,
          providerTurnId: providerTurn.id,
          runOrdinal: started.turn.runOrdinal,
          threadDisposition: "reusable",
          ...(status === "completed"
            ? { status, failure: null }
            : {
                status,
                failureItemOrdinal: 1,
                failure: {
                  class: "provider_error",
                  message: "Stopped.",
                  code: null,
                  retryable: null,
                },
              }),
        },
      ];
      yield* until(
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === started.turn.runId &&
          event.payload.status === status,
        Effect.forEach(events, (event) => Queue.offer(started.events, event)),
      );
      yield* worker.drain();
    });

    /** Reports a shell command in the thread's running turn, as the provider would. */
    const ran = Effect.fn("ran")(function* (threadId: ThreadId, input: string, exitCode: number) {
      const started = turns.findLast(({ turn }) => turn.threadId === threadId);
      assert.isDefined(started);
      const itemId = TurnItemId.make(`command:${threadId}`);
      yield* Queue.offer(started.events, {
        type: "turn_item.updated",
        driver,
        turnItem: makeTurnItem(threadId, itemId, yield* DateTime.now, {
          type: "command_execution",
          runId: started.turn.runId,
          nodeId: started.turn.rootNodeId,
          providerThreadId: started.turn.providerThread.id,
          ordinal: 100,
          input,
          cwd,
          exitCode,
        }),
      });
    });

    const call = (
      name: string,
      args: Record<string, unknown>,
      scope: McpInvocationContext.McpInvocationScope = agentIn(lead),
    ) =>
      server
        .callTool({ name, arguments: args })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
          Effect.provideService(McpSchema.McpServerClient, mcpClient),
        );
    const ok = (...args: Parameters<typeof call>) =>
      call(...args).pipe(
        Effect.map((result) => {
          assert.notStrictEqual(result.isError, true, JSON.stringify(result.content));
          return result.structuredContent as any;
        }),
      );
    /** The text the agent reads when the call fails. */
    const refusal = (...args: Parameters<typeof call>) =>
      call(...args).pipe(
        Effect.map((result) => {
          assert.strictEqual(result.isError, true, JSON.stringify(result.structuredContent));
          return JSON.stringify(result.content);
        }),
      );
    const task = (key: string) => ({
      task: `Do ${key}`,
      target: { providerInstanceId: instanceId, model: modelSelection.model },
      mode: "async",
      clientRequestId: key,
    });
    /** Delegates a task and lets its helper's provider turn start. */
    const delegate = Effect.fn("delegate")(function* (from: ThreadId, key: string) {
      const started = yield* ok("delegate_task", task(key), agentIn(from));
      const threadId = ThreadId.make(started.childThreadId);
      yield* until(providerRuns(threadId), worker.drain());
      return { threadId, taskId: started.taskId as string };
    });
    yield* startChat(lead);
    return {
      orchestrator,
      outbox,
      worker,
      schedules,
      cwd,
      startChat,
      endTurn,
      ran,
      /** Lets a queued turn of the thread start. */
      started: (threadId: ThreadId) => until(providerRuns(threadId), worker.drain()),
      say,
      call,
      ok,
      refusal,
      task,
      delegate,
      threadCount: Effect.map(
        orchestrator.getShellSnapshot(),
        (snapshot) => snapshot.threads.length,
      ),
    };
  }).pipe(Effect.provide(context));
});

const RUNNING = /Running helper limit reached \(maxRunningHelpers is (\d+)\)/;
const DEPTH = /Helper depth limit reached \(maxHelperDepth is (\d+)\)/;

describe("delegated task checks", () => {
  it.effect("reads verified once the helper has run the check it was given", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({});
      const started = yield* server.ok("delegate_task", {
        ...server.task("checked"),
        checks: ["pnpm test"],
      });
      const threadId = ThreadId.make(started.childThreadId);
      yield* server.started(threadId);
      yield* server.ran(threadId, "pnpm test", 0);
      yield* server.endTurn(threadId);
      const { status, verification } = yield* server.ok("task_status", { taskId: started.taskId });
      assert.strictEqual(status, "completed");
      assert.strictEqual(verification.state, "verified");
      assert.strictEqual(verification.checks[0].outcome, "passed");
    }).pipe(Effect.scoped),
  );
});

describe("helper limits", () => {
  it("defaults to three levels and eight running helpers, within bounds", () => {
    assert.strictEqual(DEFAULT_SERVER_SETTINGS.maxHelperDepth, 3);
    assert.strictEqual(DEFAULT_SERVER_SETTINGS.maxRunningHelpers, 8);
    const accepts = Schema.is(ServerSettingsPatch);
    assert.isTrue(accepts({ maxHelperDepth: 1, maxRunningHelpers: 1 }));
    assert.isFalse(accepts({ maxHelperDepth: 0 }));
    assert.isFalse(accepts({ maxHelperDepth: 11 }));
    assert.isFalse(accepts({ maxRunningHelpers: 0 }));
    assert.isFalse(accepts({ maxRunningHelpers: 101 }));
  });

  it.effect(
    "runs helpers up to the limit, refuses one more, and frees a finished one's place",
    () =>
      Effect.gen(function* () {
        const server = yield* makeServer({ maxRunningHelpers: 2 });
        const first = yield* server.delegate(lead, "one");
        yield* server.delegate(lead, "two");
        const threads = yield* server.threadCount;

        const refused = yield* server.refusal("delegate_task", server.task("three"));
        assert.match(refused, RUNNING);
        assert.include(refused, "already has 2 running");
        assert.include(refused, "Wait for one to finish");
        assert.strictEqual(yield* server.threadCount, threads);

        // An accepted start is answered again at the limit, and starts nothing.
        const again = yield* server.ok("delegate_task", server.task("one"));
        assert.strictEqual(again.taskId, first.taskId);

        // The refused call was not used up: the same key starts once there is room.
        yield* server.endTurn(first.threadId);
        yield* server.delegate(lead, "three");
        assert.match(yield* server.refusal("delegate_task", server.task("four")), RUNNING);
      }).pipe(Effect.scoped),
  );

  it.effect("frees the place of a helper that failed or was cancelled", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 1 });
      const failed = yield* server.delegate(lead, "fails");
      assert.match(yield* server.refusal("delegate_task", server.task("next")), RUNNING);
      yield* server.endTurn(failed.threadId, "failed");

      const queued = yield* server.ok("delegate_task", server.task("cancelled"));
      assert.match(yield* server.refusal("delegate_task", server.task("next")), RUNNING);
      yield* server.ok("task_cancel", { taskId: queued.taskId });
      yield* server.worker.drain();
      yield* server.ok("delegate_task", server.task("next"));
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a helper's place while its turn waits to continue after a restart", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 1 });
      const helper = yield* server.delegate(lead, "cut");
      const run = (yield* server.orchestrator.getThreadProjection(helper.threadId)).runs[0]!;
      yield* server.endTurn(helper.threadId, "failed");
      // As recovery leaves it: the run is over and its continuation is still to run.
      yield* server.outbox.enqueue([
        {
          id: `effect:restart-continuation:${run.id}`,
          commandId: CommandId.make("restart"),
          threadId: helper.threadId,
          request: { type: "provider-runtime.continue", sourceRunId: run.id, processLossCount: 1 },
        },
      ]);
      assert.match(yield* server.refusal("delegate_task", server.task("next")), RUNNING);
    }).pipe(Effect.scoped),
  );

  it.effect("gives the last place to only one of two starts at once", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 2 });
      const helper = yield* server.delegate(lead, "one");
      // From two threads of the job, whose commands hold different thread locks.
      const results = yield* Effect.all(
        [
          server.call("delegate_task", server.task("left")),
          server.call("delegate_task", server.task("right"), agentIn(helper.threadId)),
        ],
        { concurrency: "unbounded" },
      );
      assert.lengthOf(
        results.filter(({ isError }) => isError === true),
        1,
      );
      assert.match(JSON.stringify(results.find(({ isError }) => isError)?.content), RUNNING);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a helper nested past the depth limit, and counts every level as one job", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxHelperDepth: 2, maxRunningHelpers: 3 });
      const child = yield* server.delegate(lead, "child");
      const grandchild = yield* server.delegate(child.threadId, "grandchild");

      for (const [tool, args] of [
        ["delegate_task", server.task("too-deep")],
        ["create_threads", { threads: [{ title: "Too deep" }], clientRequestId: "too-deep" }],
        ["t3_thread_launch", { projectId, title: "Too deep", clientRequestId: "too-deep" }],
      ] as const) {
        const refused = yield* server.refusal(tool, args, agentIn(grandchild.threadId));
        assert.match(refused, DEPTH, tool);
        assert.include(refused, "3 levels below this job's first chat");
        assert.include(refused, "Trying again will not help");
      }

      // Two run below the lead, so the whole job has one place left.
      yield* server.delegate(child.threadId, "second-grandchild");
      assert.match(yield* server.refusal("delegate_task", server.task("fourth")), RUNNING);

      // Another chat is another job.
      const other = ThreadId.make("thread:other-lead");
      yield* server.startChat(other);
      yield* server.delegate(other, "other-job");
    }).pipe(Effect.scoped),
  );

  it.effect("covers launched threads, batches, forks and messages that wake an idle helper", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 2 });
      const launch = (key: string) => ({
        projectId,
        title: key,
        message: `Do ${key}`,
        clientRequestId: key,
      });
      const idle = yield* server.delegate(lead, "idle");
      yield* server.endTurn(idle.threadId);
      yield* server.ok("t3_thread_launch", launch("launched"));
      const threads = yield* server.threadCount;

      // One place is left, so a batch of two creates neither.
      const batch = (...keys: ReadonlyArray<string>) => ({
        threads: keys.map((key) => ({ title: key, prompt: `Do ${key}` })),
        clientRequestId: keys.join("+"),
      });
      const refused = yield* server.refusal("create_threads", batch("a", "b"));
      assert.match(refused, RUNNING);
      assert.include(refused, "None of the 2 helpers was started");
      assert.strictEqual(yield* server.threadCount, threads);

      yield* server.ok("create_threads", batch("a"));
      assert.match(yield* server.refusal("t3_thread_launch", launch("one-more")), RUNNING);
      const send = { threadId: idle.threadId, message: "Go on", clientRequestId: "go-on" };
      assert.match(yield* server.refusal("t3_thread_send", send), RUNNING);

      // A thread with no message starts nothing, so it needs no place until it is sent one.
      const empty = yield* server.ok("create_threads", {
        threads: [{ title: "Later" }],
        clientRequestId: "later",
      });
      assert.match(
        yield* server.refusal("t3_thread_send", {
          threadId: empty.threads[0].threadId,
          message: "Start",
          clientRequestId: "start-later",
        }),
        RUNNING,
      );

      // A fork an agent makes is its helper too.
      const fork = yield* server.ok("t3_thread_transfer", {
        threadId: idle.threadId,
        action: "fork",
        title: "Fork",
      });
      assert.match(
        yield* server.refusal("t3_thread_send", {
          threadId: fork.targetThreadId,
          message: "Start",
          clientRequestId: "start-fork",
        }),
        RUNNING,
      );

      // A person is never refused.
      yield* server.say(idle.threadId, "Please continue");
    }).pipe(Effect.scoped),
  );

  it.effect("counts a schedule an agent runs as its helper", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 1 });
      const { task } = yield* server.schedules.upsert({
        projectId,
        title: "Nightly",
        prompt: "Check the build",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        schedule: { type: "interval", everyMs: 86_400_000 },
        threadMode: "new_thread",
        enabled: true,
      });
      const helper = yield* server.delegate(lead, "one");
      const full = yield* server.ok("run_scheduled_task_now", { taskId: task.id });
      assert.isNull(full.threadId);
      assert.match(full.lastRunError, RUNNING);

      yield* server.endTurn(helper.threadId);
      const ran = yield* server.ok("run_scheduled_task_now", { taskId: task.id });
      assert.isNotNull(ran.threadId);
      assert.match(yield* server.refusal("delegate_task", server.task("two")), RUNNING);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a linked environment's helpers in the job they came from", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxHelperDepth: 3, maxRunningHelpers: 2 });
      const linked = (threadId: string, depth?: number) =>
        ({
          ...agentIn(lead),
          requestNamespace: "client:link",
          thread: undefined,
          client: {
            sessionId: "link",
            label: "Far",
            access: "full-access",
            linked: true,
            senderThread: {
              environmentId: farEnvironmentId,
              threadId: ThreadId.make(threadId),
              title: threadId,
            },
            ...(depth === undefined
              ? {}
              : {
                  senderJob: {
                    environmentId: farEnvironmentId,
                    threadId: ThreadId.make("far-lead"),
                    depth,
                  },
                }),
          },
        }) satisfies McpInvocationContext.McpInvocationScope;
      const launch = (key: string) => ({
        projectId,
        title: key,
        message: `Do ${key}`,
        clientRequestId: key,
      });
      // Two different threads there, both of one job.
      yield* server.ok("t3_thread_launch", launch("far-1"), linked("far-lead", 0));
      yield* server.ok("t3_thread_launch", launch("far-2"), linked("far-helper", 1));
      assert.match(
        yield* server.refusal("t3_thread_launch", launch("far-3"), linked("far-lead", 0)),
        RUNNING,
      );
      assert.match(
        yield* server.refusal("t3_thread_launch", launch("far-deep"), linked("far-deep", 3)),
        DEPTH,
      );
      // An older environment names only the thread, whose job is taken to start there.
      yield* server.ok("t3_thread_launch", launch("old-1"), linked("old-lead"));

      // A job that began here comes back through a link as itself.
      const back = linked("far-helper");
      yield* server.ok("t3_thread_launch", launch("back"), {
        ...back,
        client: { ...back.client, senderJob: { environmentId, threadId: lead, depth: 1 } },
      });
      yield* server.delegate(lead, "local");
      assert.match(yield* server.refusal("delegate_task", server.task("one-more")), RUNNING);
    }).pipe(Effect.scoped),
  );

  it.effect("holds a place for a helper that starts in a linked environment", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 1 });
      const { helperPlaces } = server.orchestrator;
      const failsThere = yield* Effect.scoped(
        Effect.acquireRelease(helperPlaces.hold("remote", lead), (release) => release).pipe(
          Effect.andThen(server.refusal("delegate_task", server.task("meanwhile"))),
        ),
      );
      assert.match(failsThere, RUNNING);
      // It did not start after all, so the place is free again.
      yield* server.delegate(lead, "after");
      const error = yield* helperPlaces.hold("another", lead).pipe(Effect.asVoid, Effect.flip);
      assert.match(error.message, RUNNING);
    }).pipe(Effect.scoped),
  );
});
