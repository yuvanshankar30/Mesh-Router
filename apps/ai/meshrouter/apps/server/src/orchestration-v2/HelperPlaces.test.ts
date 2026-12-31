import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  type RunId,
  ThreadId,
  TurnItemId,
} from "@meshrouter/contracts/baseSchemas";
import { GitCommandError } from "@meshrouter/contracts/git";
import type { OrchestrationV2DomainEvent } from "@meshrouter/contracts/orchestrationV2";
import type { TurnTokenUsage } from "@meshrouter/contracts/providerRuntime";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { DEFAULT_SERVER_SETTINGS, ServerSettingsPatch } from "@meshrouter/contracts/settings";
import type * as ProviderAdapter from "@meshrouter/provider-core/server/ProviderAdapter";
import * as ProviderContinuationRequests from "@meshrouter/provider-core/server/ProviderContinuationRequests";
import * as IdAllocator from "@meshrouter/provider-core/server/IdAllocator";
import { checkpointWorkspace } from "@meshrouter/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeTurnItem } from "../../testkit/PersistenceFixtures.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as ProviderContinuationService from "./ProviderContinuationService.ts";
import {
  CanChangeJobTokenBudget,
  JOB_TOKEN_WARNING,
  jobTokenWarningItemId,
} from "./JobTokenUsage.ts";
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
  readonly jobTokenBudget?: number;
  readonly idleLead?: boolean;
  readonly steerPrompts?: Array<string>;
  readonly maxRunningHelpers?: number;
  readonly plainFolder?: boolean;
  /** Delivers helpers' results to whoever asked for them, as the running server does. */
  readonly wakes?: boolean;
  readonly beforeStatus?: (cwd: string) => Effect.Effect<void, GitCommandError>;
  readonly persisted?: {
    readonly cwd: string;
    readonly database: string;
    readonly home?: string;
    readonly reopen?: boolean;
  };
}) {
  const cwd =
    limits.persisted?.cwd ??
    (yield* limits.plainFolder
      ? FileSystem.FileSystem.pipe(
          Effect.flatMap((fs) => fs.makeTempDirectoryScoped({ prefix: "helper-plain-" })),
          Effect.provide(NodeServices.layer),
        )
      : checkpointWorkspace("helper-places"));
  const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
  /** The threads whose provider turn was told to stop. */
  const interrupted = new Set<ThreadId>();
  const scripted = McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId,
    driver,
    model: modelSelection.model,
    cwd,
    capabilities: CodexProviderCapabilities,
    turns,
    // As a provider does: the stopped turn ends.
    onInterrupt: ({ providerThread, providerTurnId }) => {
      const stopped = turns.findLast(({ turn }) => turn.providerThread.id === providerThread.id);
      assert.isDefined(stopped);
      interrupted.add(stopped.turn.threadId);
      return Queue.offer(stopped.events, {
        type: "turn.terminal",
        driver,
        providerThreadId: providerThread.id,
        providerTurnId,
        runOrdinal: stopped.turn.runOrdinal,
        threadDisposition: "reusable",
        status: "interrupted",
        failure: null,
      });
    },
  });
  const steerPrompts = limits.steerPrompts;
  const adapter: typeof scripted =
    steerPrompts === undefined
      ? scripted
      : {
          ...scripted,
          openSession: (input) =>
            scripted.openSession(input).pipe(
              Effect.map((session) => ({
                ...session,
                steerTurn: (input) =>
                  Effect.sync(() => {
                    steerPrompts.push(input.message.text);
                  }),
              })),
            ),
        };
  const beforeStatus = limits.beforeStatus;
  const layerOrchestrator =
    beforeStatus === undefined
      ? McpHttpServer.layerOrchestratorToolkit
      : McpHttpServer.layerOrchestratorToolkit.pipe(
          Layer.provide(
            Layer.effect(
              GitVcsDriver.GitVcsDriver,
              Effect.map(GitVcsDriver.GitVcsDriver, (git) => ({
                ...git,
                statusDetailsLocal: (cwd, options) =>
                  beforeStatus(cwd).pipe(Effect.andThen(git.statusDetailsLocal(cwd, options))),
              })),
            ),
          ),
        );
  const wakes = limits.wakes ? ProviderContinuationRequests.layer : undefined;
  const layerServer = Layer.mergeAll(
    layerOrchestrator,
    McpHttpServer.layerThreadToolkit,
    McpHttpServer.layerProjectRegistration,
  ).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provide(ProviderRegistryMock.layer([provider])),
    Layer.provide(DocumentText.layer),
    Layer.provideMerge(
      McpToolkitSupport.makeMcpTestBaseLayer({
        prefix: "mesh-helper-places-",
        name: "helper-places",
        adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
        settings: limits,
        ...(limits.persisted?.home === undefined ? {} : { home: limits.persisted.home }),
        ...(wakes === undefined ? {} : { continuationRequests: wakes }),
        ...(limits.persisted === undefined
          ? {}
          : {
              databaseLayer: SqlitePersistence.layerFromPath(limits.persisted.database).pipe(
                Layer.provide(NodeServices.layer),
              ),
            }),
        environmentDescriptor: descriptorOf(environmentId, "Helper Places"),
      }),
    ),
  );
  const context = yield* Layer.build(
    wakes === undefined
      ? layerServer
      : ProviderContinuationService.layer.pipe(
          Layer.provide(Layer.mergeAll(IdAllocator.layer, EffectOutbox.layer, wakes)),
          Layer.provideMerge(layerServer),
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
    const addProject = (id: ProjectId, folder: string) =>
      projects.apply({
        sequence: 1,
        eventId: EventId.make(`seed:${id}`),
        aggregateKind: "project",
        aggregateId: id,
        occurredAt: "2026-12-01T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId: id,
          title: "helper-places",
          workspaceRoot: folder,
          defaultModelSelection: modelSelection,
          scripts: [],
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      });
    if (!limits.persisted?.reopen) yield* addProject(projectId, cwd);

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
    const say = (threadId: ThreadId, text: string, targetRunId?: RunId) =>
      orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`say:${threadId}:${text}`),
        threadId,
        messageId: MessageId.make(`message:${threadId}:${text}`),
        text,
        attachments: [],
        dispatchMode:
          targetRunId === undefined
            ? { type: "start_immediately" }
            : { type: "steer_active", targetRunId },
        createdBy: "user",
        creationSource: "web",
      });
    /** A person's chat with its first turn running. */
    const startChat = Effect.fn("startChat")(function* (
      threadId: ThreadId,
      workspace: { readonly projectId?: ProjectId; readonly cwd?: string } = {},
    ) {
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`create:${threadId}`),
        threadId,
        ...(threadId === lead && limits.jobTokenBudget !== undefined
          ? { jobTokenBudget: limits.jobTokenBudget }
          : {}),
        projectId: workspace.projectId ?? projectId,
        title: "Lead",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: workspace.cwd ?? cwd,
        createdBy: "user",
        creationSource: "web",
      });
      if (threadId === lead && limits.idleLead === true) return;
      yield* until(
        providerRuns(threadId),
        say(threadId, "Lead the work").pipe(Effect.andThen(worker.drain())),
      );
    });
    /** Ends the thread's provider turn, as the provider reports it. */
    const endTurn = Effect.fn("endTurn")(function* (
      threadId: ThreadId,
      status: "completed" | "failed" = "completed",
      failureClass: "provider_error" | "usage_limit" = "provider_error",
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
                  class: failureClass,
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

    const reportUsage = Effect.fn("reportUsage")(function* (
      threadId: ThreadId,
      sample: string,
      usage?: TurnTokenUsage,
    ) {
      const projection = yield* orchestrator.getThreadProjection(threadId);
      const turn = projection.providerTurns.findLast(({ status }) => status === "running");
      assert.isDefined(turn);
      const { turnTokenUsage: _previous, ...rest } = turn;
      yield* eventSink.write({
        events: [
          {
            id: EventId.make(`usage:${threadId}:${sample}`),
            type: "provider-turn.updated",
            threadId,
            occurredAt: yield* DateTime.now,
            payload: { ...rest, ...(usage === undefined ? {} : { turnTokenUsage: usage }) },
          },
        ],
      });
    });
    /** Reports a shell command in the thread's running turn, as the provider would. */
    const ran = Effect.fn("ran")(function* (
      threadId: ThreadId,
      input: string,
      exitCode: number,
      status?: "running",
    ) {
      const started = turns.findLast(({ turn }) => turn.threadId === threadId);
      assert.isDefined(started);
      const itemId = TurnItemId.make(`command:${threadId}`);
      const checkout =
        (yield* orchestrator.getThreadProjection(threadId)).thread.worktreePath ?? cwd;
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
          cwd: checkout,
          exitCode,
          ...(status === undefined ? {} : { status }),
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
      workspaceAccess: "read",
    });
    /** Delegates a task and lets its helper's provider turn start. */
    const delegate = Effect.fn("delegate")(function* (from: ThreadId, key: string) {
      const started = yield* ok("delegate_task", task(key), agentIn(from));
      const threadId = ThreadId.make(started.childThreadId);
      yield* until(providerRuns(threadId), worker.drain());
      return { threadId, taskId: started.taskId as string };
    });
    if (!limits.persisted?.reopen) yield* startChat(lead);
    return {
      orchestrator,
      outbox,
      worker,
      schedules,
      cwd,
      addProject,
      startChat,
      interrupted,
      /** The "Stop whole job" command a client sends. */
      stopJob: (threadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.stop",
          commandId: CommandId.make(`stop-job:${threadId}`),
          threadId,
          wholeJob: true,
        }),
      endTurn,
      reportUsage,
      writeEvents: (events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
        eventSink.write({ events }),
      lastPrompt: (threadId: ThreadId) =>
        turns.findLast(({ turn }) => turn.threadId === threadId)?.turn.message.text,
      ran,
      /** Watches for the thread's next run, from now. Join it after what leads to it. */
      created: (threadId: ThreadId) =>
        eventSink.latestSequence().pipe(
          Effect.flatMap((afterSequence) =>
            orchestrator.streamDomainEventsFrom(afterSequence).pipe(
              Stream.filter((event) => event.type === "run.created" && event.threadId === threadId),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkChild,
            ),
          ),
        ),
      /** Lets a queued turn of the thread start. */
      started: (threadId: ThreadId) => until(providerRuns(threadId), worker.drain()),
      prepared: (threadId: ThreadId) =>
        orchestrator.streamDomainEventsFrom(0).pipe(
          Stream.filter(
            (event) =>
              event.threadId === threadId &&
              event.type === "run.updated" &&
              event.payload.status === "starting",
          ),
          Stream.take(1),
          Stream.runDrain,
        ),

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

const modelUsage = (inputTokens: number, outputTokens: number): TurnTokenUsage => ({
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: false,
  inputTokens,
  outputTokens,
});

describe("job token budgets", () => {
  it.effect("uses the native task's parent turn when the provider thread has no fork link", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ jobTokenBudget: 100 });
      const child = yield* server.delegate(lead, "native-usage");
      const parent = yield* server.orchestrator.getThreadProjection(lead);
      const native = yield* server.orchestrator.getThreadProjection(child.threadId);
      const run = parent.runs.find(({ status }) => status === "running");
      assert.isDefined(run);
      assert.isNotNull(run.rootNodeId);
      const now = yield* DateTime.now;
      yield* server.writeEvents([
        {
          id: EventId.make("event:native-usage:metadata"),
          type: "thread.metadata-updated",
          threadId: child.threadId,
          occurredAt: now,
          payload: { ...native.thread, creationSource: "provider" },
        },
        {
          id: EventId.make("event:native-usage:task"),
          type: "subagent.updated",
          threadId: lead,
          occurredAt: now,
          payload: {
            id: NodeId.make("node:native-usage"),
            threadId: lead,
            runId: run.id,
            parentNodeId: run.rootNodeId,
            origin: "provider_native",
            createdBy: "agent",
            driver,
            providerInstanceId: instanceId,
            providerThreadId: native.thread.activeProviderThreadId,
            childThreadId: child.threadId,
            nativeTaskRef: null,
            prompt: "Count native usage",
            title: null,
            model: null,
            status: "running",
            result: null,
            startedAt: now,
            completedAt: null,
            updatedAt: now,
          },
        },
      ]);
      yield* server.reportUsage(lead, "parent-with-native-usage", {
        ...modelUsage(10, 5),
        hasSubagents: true,
        otherUsage: { inputTokens: 3, outputTokens: 1 },
      });
      yield* server.reportUsage(child.threadId, "covered-native-usage", modelUsage(9, 3));
      assert.include((yield* server.ok("task_status", { taskId: child.taskId })).jobUsage, {
        usedTokens: 19,
        lowerBound: false,
      });
    }),
  );

  it.effect(
    "counts the lead, nested helpers and native ledger, warns once, and refuses concurrent starts at the limit",
    () =>
      Effect.gen(function* () {
        const server = yield* makeServer({ jobTokenBudget: 100 });
        const child = yield* server.delegate(lead, "child");
        const nested = yield* server.delegate(child.threadId, "nested");
        yield* server.reportUsage(lead, "native-ledger", {
          ...modelUsage(20, 5),
          hasSubagents: true,
          otherUsage: { inputTokens: 4, outputTokens: 1 },
        });
        yield* server.reportUsage(child.threadId, "first", modelUsage(15, 5));
        const partial = yield* server.ok("task_status", { taskId: child.taskId });
        assert.include(partial.jobUsage, { usedTokens: 50, budgetTokens: 100, lowerBound: true });
        assert.match(partial.jobUsage.message, /lower bound/);

        yield* server.reportUsage(nested.threadId, "nested", modelUsage(25, 5));
        const notice = yield* server.orchestrator.streamDomainEventsFrom(0).pipe(
          Stream.filter(
            (event) =>
              event.type === "turn-item.updated" &&
              event.threadId === lead &&
              event.payload.type === "system_notice" &&
              event.payload.title === "Job token budget warning",
          ),
          Stream.take(1),
          Stream.runHead,
        );
        assert.equal(notice._tag, "Some");
        if (notice._tag === "Some" && notice.value.type === "turn-item.updated")
          assert.isAbove(notice.value.payload.ordinal, 0);
        const eighty = yield* server.ok(
          "task_status",
          { taskId: nested.taskId },
          agentIn(child.threadId),
        );
        assert.include(eighty.jobUsage, { usedTokens: 80, budgetTokens: 100, lowerBound: false });

        yield* server.reportUsage(child.threadId, "replacement", modelUsage(35, 5));
        yield* server.reportUsage(child.threadId, "metadata-only");
        const results = yield* Effect.all(
          [
            server.refusal("delegate_task", server.task("at-limit-left")),
            server.refusal("delegate_task", server.task("at-limit-right"), agentIn(child.threadId)),
          ],
          { concurrency: 2 },
        );
        for (const refused of results)
          assert.include(refused, "Job token budget reached (100 of 100 tokens reported).");
        const status = yield* server.ok("task_status", { taskId: child.taskId });
        assert.equal(status.jobUsage.usedTokens, 100);
        assert.equal(status.status, "running");
        const leadThread = yield* server.orchestrator.getThreadProjection(lead);
        assert.lengthOf(
          leadThread.turnItems.filter(
            (item) => item.type === "system_notice" && item.title === "Job token budget warning",
          ),
          1,
        );
      }),
  );

  it.effect("keeps the budget and refusal after restarting with the same database", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* checkpointWorkspace("job-budget-restart");
      const data = yield* fs.makeTempDirectoryScoped({ prefix: "budget-db-" });
      const persisted = { cwd, database: path.join(data, "state.sqlite") };
      const task = yield* Effect.gen(function* () {
        const server = yield* makeServer({ persisted, jobTokenBudget: 10 });
        const child = yield* server.delegate(lead, "existing");
        yield* server.reportUsage(lead, "before-restart", modelUsage(6, 4));
        return child.taskId;
      }).pipe(Effect.scoped);
      const server = yield* makeServer({ persisted: { ...persisted, reopen: true } });
      const status = yield* server.ok("task_status", { taskId: task });
      assert.include(status.jobUsage, { usedTokens: 10, budgetTokens: 10 });
      const refused = yield* server.refusal("delegate_task", server.task("after-restart"));
      assert.include(refused, "Job token budget reached (10 of 10 tokens reported).");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("omits token usage in an unlimited job without changing helper admission", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({});
      yield* server.reportUsage(lead, "unlimited", modelUsage(900, 100));
      const child = yield* server.delegate(lead, "unlimited-child");
      const status = yield* server.ok("task_status", { taskId: child.taskId });
      assert.isUndefined(status.jobUsage);
      assert.equal(status.status, "running");
    }),
  );

  it.effect("only an authorized person on the lead can raise or remove a reached budget", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ jobTokenBudget: 10, maxRunningHelpers: 4 });
      const child = yield* server.delegate(lead, "existing");
      yield* server.reportUsage(lead, "cap", modelUsage(9, 1));
      const edit = (threadId: ThreadId, budget: number | null, key: string) =>
        server.orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(key),
          threadId,
          jobTokenBudget: budget,
        });
      assert.include(yield* server.refusal("delegate_task", server.task("at-cap")), "10 of 10");
      yield* edit(lead, 20, "agent-edit").pipe(Effect.flip);
      yield* edit(child.threadId, 20, "child-edit").pipe(
        Effect.provideService(CanChangeJobTokenBudget, true),
        Effect.flip,
      );
      assert.include(
        yield* server.refusal("delegate_task", server.task("still-at-cap")),
        "10 of 10",
      );
      yield* edit(lead, 20, "raise").pipe(Effect.provideService(CanChangeJobTokenBudget, true));
      const started = yield* server.delegate(lead, "after-raise");
      assert.include((yield* server.ok("task_status", { taskId: started.taskId })).jobUsage, {
        usedTokens: 10,
        budgetTokens: 20,
      });
      yield* edit(lead, null, "remove").pipe(Effect.provideService(CanChangeJobTokenBudget, true));
      yield* server.delegate(lead, "after-remove");
      assert.isUndefined((yield* server.ok("task_status", { taskId: started.taskId })).jobUsage);
    }),
  );

  it.effect("keeps a runless warning through restart and sends it on the next prompt only", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* checkpointWorkspace("job-warning-restart");
      const data = yield* fs.makeTempDirectoryScoped({ prefix: "budget-warning-db-" });
      const persisted = { cwd, database: path.join(data, "state.sqlite") };
      yield* Effect.gen(function* () {
        const server = yield* makeServer({ persisted, jobTokenBudget: 1, idleLead: true });
        yield* server.orchestrator.streamDomainEventsFrom(0).pipe(
          Stream.filter(
            (event) =>
              event.type === "turn-item.updated" &&
              event.payload.id === jobTokenWarningItemId(lead),
          ),
          Stream.take(1),
          Stream.runDrain,
        );
        const { runs, turnItems } = yield* server.orchestrator.getThreadProjection(lead);
        assert.isEmpty(runs);
        assert.equal(turnItems.find(({ id }) => id === jobTokenWarningItemId(lead))?.runId, null);
      }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const server = yield* makeServer({ persisted: { ...persisted, reopen: true } });
        yield* server.say(lead, "First prompt");
        yield* server.started(lead);
        assert.include(server.lastPrompt(lead), JOB_TOKEN_WARNING);
        yield* server.endTurn(lead);
      }).pipe(Effect.scoped);
      const server = yield* makeServer({ persisted: { ...persisted, reopen: true } });
      yield* server.say(lead, "Second prompt");
      yield* server.started(lead);
      assert.notInclude(server.lastPrompt(lead), JOB_TOKEN_WARNING);
      const { turnItems } = yield* server.orchestrator.getThreadProjection(lead);
      const warnings = turnItems.filter(({ id }) => id === jobTokenWarningItemId(lead));
      assert.lengthOf(warnings, 1);
      assert.include(warnings[0], { jobTokenWarningDelivered: true });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("sends a pending warning with the next steering message to the running lead", () =>
    Effect.gen(function* () {
      const steerPrompts: Array<string> = [];
      const server = yield* makeServer({ jobTokenBudget: 10, steerPrompts });
      yield* server.reportUsage(lead, "warn-during-run", modelUsage(5, 3));
      yield* server.orchestrator.streamDomainEventsFrom(0).pipe(
        Stream.filter(
          (event) =>
            event.type === "turn-item.updated" && event.payload.id === jobTokenWarningItemId(lead),
        ),
        Stream.take(1),
        Stream.runDrain,
      );
      const { runs } = yield* server.orchestrator.getThreadProjection(lead);
      const running = runs.find(({ status }) => status === "running");
      assert.isDefined(running);
      yield* server.say(lead, "First steer", running.id);
      yield* server.worker.drain();
      yield* server.say(lead, "Second steer", running.id);
      yield* server.worker.drain();
      assert.deepEqual(steerPrompts, [
        `${JOB_TOKEN_WARNING}\n\nUser message:\nFirst steer`,
        "Second steer",
      ]);
    }),
  );
});

describe("helper checkout isolation", () => {
  it.effect(
    "gives concurrent writers separate checkouts and keeps readers in the shared folder",
    () =>
      Effect.gen(function* () {
        const server = yield* makeServer({ maxRunningHelpers: 4 });
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fs.writeFileString(path.join(server.cwd, "README.md"), "uncommitted parent edit");
        const writer = (key: string) =>
          server.ok("delegate_task", {
            ...server.task(key),
            workspaceAccess: "write",
            isolation: "shared",
          });
        const [left, right] = yield* Effect.all([writer("left"), writer("right")], {
          concurrency: 2,
        });
        const reader = yield* server.ok("delegate_task", server.task("reader"));
        for (const result of [left, right]) {
          assert.match(result.workspaceNotice, /shared folder has uncommitted changes/);
        }
        const leftId = ThreadId.make(left.childThreadId);
        const rightId = ThreadId.make(right.childThreadId);
        yield* server.prepared(leftId);
        yield* server.prepared(rightId);
        const leftThread = (yield* server.orchestrator.getThreadProjection(leftId)).thread;
        const rightThread = (yield* server.orchestrator.getThreadProjection(rightId)).thread;
        const readerThread = (yield* server.orchestrator.getThreadProjection(
          ThreadId.make(reader.childThreadId),
        )).thread;
        assert.equal(readerThread.worktreePath, server.cwd);
        assert.equal(readerThread.workspaceAccess, "read");
        assert.isNotNull(leftThread.worktreePath);
        assert.isNotNull(rightThread.worktreePath);
        assert.notEqual(leftThread.worktreePath, server.cwd);
        assert.notEqual(rightThread.worktreePath, server.cwd);
        assert.notEqual(leftThread.worktreePath, rightThread.worktreePath);
        assert.equal(
          yield* fs.readFileString(path.join(leftThread.worktreePath, "README.md")),
          "# helper-places\n",
        );
        yield* fs.writeFileString(path.join(leftThread.worktreePath, "README.md"), "left edit");
        yield* fs.writeFileString(path.join(rightThread.worktreePath, "README.md"), "right edit");
        assert.equal(
          yield* fs.readFileString(path.join(server.cwd, "README.md")),
          "uncommitted parent edit",
        );
        assert.equal(
          yield* fs.readFileString(path.join(leftThread.worktreePath, "README.md")),
          "left edit",
        );

        // The documented merge preview uses commits and leaves both checkouts untouched.
        const git = yield* VcsProcess.VcsProcess;
        for (const cwd of [leftThread.worktreePath, rightThread.worktreePath]) {
          yield* git.run({
            operation: "HelperPlaces.commit",
            cwd,
            command: "git",
            args: [
              "-c",
              "user.name=Test",
              "-c",
              "user.email=test@example.net",
              "commit",
              "-am",
              "helper edit",
            ],
          });
        }
        const preview = yield* git.run({
          operation: "HelperPlaces.mergePreview",
          cwd: leftThread.worktreePath,
          command: "git",
          args: [
            "merge-tree",
            "--write-tree",
            "--name-only",
            "--no-messages",
            "HEAD",
            rightThread.branch!,
          ],
          allowNonZeroExit: true,
        });
        assert.equal(preview.exitCode, 1);
        assert.include(preview.stdout.split("\n"), "README.md");
        assert.equal(
          yield* fs.readFileString(path.join(leftThread.worktreePath, "README.md")),
          "left edit",
        );
        assert.equal(
          yield* fs.readFileString(path.join(rightThread.worktreePath, "README.md")),
          "right edit",
        );
      }).pipe(Effect.provide(Layer.provideMerge(VcsProcess.layer, NodeServices.layer))),
  );

  it.effect("reserves the initially free checkout for only one simultaneous writer", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 4 });
      const reader = yield* server.delegate(lead, "reader-lead");
      yield* server.endTurn(lead);
      const start = (key: string) =>
        server.ok(
          "delegate_task",
          { ...server.task(key), workspaceAccess: "write" },
          agentIn(reader.threadId),
        );
      const results = yield* Effect.all([start("first"), start("second")], { concurrency: 2 });
      const shared = results.find((result) => result.workspaceNotice === undefined);
      const isolated = results.find((result) => result.workspaceNotice !== undefined);
      assert.isDefined(shared);
      assert.isDefined(isolated);
      const sharedThread = (yield* server.orchestrator.getThreadProjection(
        ThreadId.make(shared.childThreadId),
      )).thread;
      assert.equal(sharedThread.worktreePath, server.cwd);
      const isolatedId = ThreadId.make(isolated.childThreadId);
      yield* server.prepared(isolatedId);
      const isolatedThread = (yield* server.orchestrator.getThreadProjection(isolatedId)).thread;
      assert.isNotNull(isolatedThread.worktreePath);
      assert.notEqual(isolatedThread.worktreePath, server.cwd);
    }),
  );

  it.effect("isolates a helper's nested writer from an archived thread still running", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 5 });
      const reader = yield* server.delegate(lead, "reader");
      const nestedReader = yield* server.delegate(reader.threadId, "nested-reader");
      yield* server.endTurn(lead);
      const archivedWriter = ThreadId.make("thread:archived-writer");
      yield* server.startChat(archivedWriter);
      yield* server.orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("archive:writer"),
        threadId: archivedWriter,
      });
      const snapshot = yield* server.orchestrator.getShellSnapshot();
      assert.equal(
        snapshot.archivedThreads.find(({ id }) => id === archivedWriter)?.activityRunStatus,
        "running",
      );
      const writer = yield* server.ok(
        "delegate_task",
        { ...server.task("nested-writer"), workspaceAccess: "write" },
        agentIn(nestedReader.threadId),
      );
      const writerId = ThreadId.make(writer.childThreadId);
      yield* server.prepared(writerId);
      const { thread } = yield* server.orchestrator.getThreadProjection(writerId);
      assert.isNotNull(thread.worktreePath);
      assert.notEqual(thread.worktreePath, server.cwd);
    }),
  );

  it.effect.each([
    { kind: "Git checkout", plainFolder: false },
    { kind: "plain folder", plainFolder: true },
  ])("detects a writer above a helper in a nested $kind", ({ plainFolder }) =>
    Effect.gen(function* () {
      const server = yield* makeServer({ plainFolder, maxRunningHelpers: 4 });
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const nested = path.join(server.cwd, "nested");
      yield* fs.makeDirectory(nested);
      const nestedLead = ThreadId.make("thread:nested");
      yield* server.startChat(nestedLead, { cwd: nested });
      const reader = yield* server.delegate(nestedLead, "nested-reader");
      yield* server.endTurn(nestedLead);
      const writer = { ...server.task("nested-writer"), workspaceAccess: "write" };
      if (plainFolder) {
        assert.include(
          yield* server.refusal("delegate_task", writer, agentIn(reader.threadId)),
          "no Git repository available",
        );
      } else {
        const started = yield* server.ok("delegate_task", writer, agentIn(reader.threadId));
        const writerId = ThreadId.make(started.childThreadId);
        yield* server.prepared(writerId);
        const { thread } = yield* server.orchestrator.getThreadProjection(writerId);
        assert.isNotNull(thread.worktreePath);
        assert.notEqual(thread.worktreePath, nested);
        assert.notEqual(thread.worktreePath, server.cwd);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("a hung Git status blocks only its checkout and cancellation releases it", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const otherCwd = yield* checkpointWorkspace("helper-other");
      let probeCount = 0;
      const server = yield* makeServer({
        maxRunningHelpers: 4,
        beforeStatus: (cwd) =>
          cwd === otherCwd
            ? Effect.void
            : Effect.suspend(() => {
                probeCount += 1;
                if (probeCount === 1)
                  return Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never));
                return Effect.fail(
                  new GitCommandError({
                    operation: "status",
                    command: "git status",
                    cwd,
                    detail: "test status failure",
                  }),
                );
              }),
      });
      const otherProject = ProjectId.make("project:other");
      const otherLead = ThreadId.make("thread:other");
      yield* server.addProject(otherProject, otherCwd);
      yield* server.startChat(otherLead, { projectId: otherProject, cwd: otherCwd });
      const writer = (key: string) => ({ ...server.task(key), workspaceAccess: "write" });
      const pending = yield* server.ok("delegate_task", writer("cancelled")).pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      const other = yield* server.ok("delegate_task", writer("other"), agentIn(otherLead));
      assert.isString(other.childThreadId);
      yield* Fiber.interrupt(pending);
      assert.equal(yield* server.threadCount, 3);
      const retried = yield* server.ok("delegate_task", writer("cancelled"));
      assert.include(retried.workspaceNotice, "Couldn't check for uncommitted changes.");
      assert.equal(yield* server.threadCount, 4);
    }),
  );

  it.effect("refuses a writer in a plain folder while allowing readers", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ plainFolder: true });
      const { workspaceAccess: _access, ...writer } = server.task("writer");
      const refusal = yield* server.refusal("delegate_task", writer);
      assert.include(refusal, "no Git repository available");
      assert.include(
        refusal,
        "Start a read-only helper, or start the writing task in a separate Git checkout.",
      );
      const reader = yield* server.ok("delegate_task", server.task("reader"));
      const child = yield* server.orchestrator.getThreadProjection(
        ThreadId.make(reader.childThreadId),
      );
      assert.equal(child.thread.worktreePath, server.cwd);
    }),
  );
  it.effect(
    "keeps the reader declaration and the writer checkout after restarting the server",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* checkpointWorkspace("helper-restart");
        const data = yield* fs.makeTempDirectoryScoped({ prefix: "helper-restart-db-" });
        const persisted = { cwd, database: path.join(data, "state.sqlite") };
        const before = yield* Effect.gen(function* () {
          const server = yield* makeServer({ persisted });
          const reader = yield* server.ok("delegate_task", server.task("restart-reader"));
          const writer = yield* server.ok("delegate_task", {
            ...server.task("restart-writer"),
            workspaceAccess: "write",
          });
          const writerId = ThreadId.make(writer.childThreadId);
          yield* server.prepared(writerId);
          const { thread } = yield* server.orchestrator.getThreadProjection(writerId);
          assert.isNotNull(thread.worktreePath);
          return {
            readerId: ThreadId.make(reader.childThreadId),
            writerId,
            path: thread.worktreePath,
          };
        }).pipe(Effect.scoped);
        const server = yield* makeServer({ persisted: { ...persisted, reopen: true } });
        const reader = (yield* server.orchestrator.getThreadProjection(before.readerId)).thread;
        const writer = (yield* server.orchestrator.getThreadProjection(before.writerId)).thread;
        assert.equal(reader.workspaceAccess, "read");
        assert.equal(reader.worktreePath, cwd);
        assert.equal(writer.worktreePath, before.path);
        const retry = yield* server.ok("delegate_task", {
          ...server.task("restart-writer"),
          workspaceAccess: "write",
        });
        assert.equal(retry.childThreadId, before.writerId);
        assert.equal(retry.worktreePath, before.path);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});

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
        ["mesh_thread_launch", { projectId, title: "Too deep", clientRequestId: "too-deep" }],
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
      yield* server.ok("mesh_thread_launch", launch("launched"));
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
      assert.match(yield* server.refusal("mesh_thread_launch", launch("one-more")), RUNNING);
      const send = { threadId: idle.threadId, message: "Go on", clientRequestId: "go-on" };
      assert.match(yield* server.refusal("mesh_thread_send", send), RUNNING);

      // A thread with no message starts nothing, so it needs no place until it is sent one.
      const empty = yield* server.ok("create_threads", {
        threads: [{ title: "Later" }],
        clientRequestId: "later",
      });
      assert.match(
        yield* server.refusal("mesh_thread_send", {
          threadId: empty.threads[0].threadId,
          message: "Start",
          clientRequestId: "start-later",
        }),
        RUNNING,
      );

      // A fork an agent makes is its helper too.
      const fork = yield* server.ok("mesh_thread_transfer", {
        threadId: idle.threadId,
        action: "fork",
        title: "Fork",
      });
      assert.match(
        yield* server.refusal("mesh_thread_send", {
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

  it.effect("carries a helper's helper result up one level at a time", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ wakes: true });
      const child = yield* server.delegate(lead, "child");
      const grandchild = yield* server.delegate(child.threadId, "grandchild");
      const task = (threadId: ThreadId) =>
        server.orchestrator
          .getThreadProjection(threadId)
          .pipe(Effect.map(({ subagents }) => subagents[0]!.status));
      const runs = (threadId: ThreadId) =>
        server.orchestrator
          .getThreadProjection(threadId)
          .pipe(Effect.map(({ runs }) => runs.length));

      // The helper's own turn ends first. The lead is not told it is done.
      yield* server.endTurn(child.threadId);
      assert.strictEqual(yield* task(lead), "running");
      assert.strictEqual(yield* task(child.threadId), "running");

      // Its helper finishes: the result wakes the helper, not the lead.
      const woken = yield* server.created(child.threadId);
      yield* server.endTurn(grandchild.threadId);
      yield* Fiber.join(woken);
      yield* server.started(child.threadId);
      assert.strictEqual(yield* task(child.threadId), "completed");
      assert.strictEqual(yield* task(lead), "running");
      assert.strictEqual(yield* runs(lead), 1);
      assert.include(server.lastPrompt(child.threadId), grandchild.threadId);

      // Only the helper's answer after that ends its task for the lead.
      yield* server.endTurn(child.threadId);
      assert.strictEqual(yield* task(lead), "completed");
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
      yield* server.ok("mesh_thread_launch", launch("far-1"), linked("far-lead", 0));
      yield* server.ok("mesh_thread_launch", launch("far-2"), linked("far-helper", 1));
      assert.match(
        yield* server.refusal("mesh_thread_launch", launch("far-3"), linked("far-lead", 0)),
        RUNNING,
      );
      assert.match(
        yield* server.refusal("mesh_thread_launch", launch("far-deep"), linked("far-deep", 3)),
        DEPTH,
      );
      // An older environment names only the thread, whose job is taken to start there.
      yield* server.ok("mesh_thread_launch", launch("old-1"), linked("old-lead"));

      // A job that began here comes back through a link as itself.
      const back = linked("far-helper");
      yield* server.ok("mesh_thread_launch", launch("back"), {
        ...back,
        client: { ...back.client, senderJob: { environmentId, threadId: lead, depth: 1 } },
      });
      yield* server.delegate(lead, "local");
      assert.match(yield* server.refusal("delegate_task", server.task("one-more")), RUNNING);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { state: "running", atLimit: false },
    { state: "waiting at a usage limit", atLimit: true },
  ])("a linked lead's Stop whole job stops what it launched here, $state", ({ atLimit }) =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 8 });
      const farEnvironmentId = EnvironmentId.make("environment:far");
      const farLead = ThreadId.make("far-lead");
      const fromFar = {
        ...agentIn(lead),
        requestNamespace: "client:link",
        thread: undefined,
        client: {
          sessionId: "link",
          label: "Far",
          access: "full-access",
          linked: true,
          senderThread: { environmentId: farEnvironmentId, threadId: farLead, title: "Far" },
          senderJob: { environmentId: farEnvironmentId, threadId: farLead, depth: 0 },
        },
      } satisfies McpInvocationContext.McpInvocationScope;
      const launched = yield* server.ok(
        "mesh_thread_launch",
        { projectId, title: "Far work", message: "Go", clientRequestId: "far" },
        fromFar,
      );
      const threadId = ThreadId.make(launched.threadId);
      const local = yield* server.delegate(lead, "local");
      yield* server.started(threadId);
      // It can start again by itself after the reset, so the stop has to reach it too.
      if (atLimit) yield* server.endTurn(threadId, "failed", "usage_limit");
      const working = (id: ThreadId) =>
        server.orchestrator
          .getThreadProjection(id)
          .pipe(Effect.map(({ runs }) => runs.at(-1)!.status));

      const stop = {
        threadId: farLead,
        job: { environmentId: farEnvironmentId, threadId: farLead },
        clientRequestId: "stop-far-job",
      };
      // An agent here cannot use it.
      yield* server.refusal("mesh_thread_interrupt", stop);
      yield* server.ok("mesh_thread_interrupt", stop, fromFar);
      yield* server.worker.drain();
      assert.notStrictEqual(yield* working(threadId), "running");
      assert.strictEqual(yield* working(local.threadId), "running");
      const { turnItems } = yield* server.orchestrator.getThreadProjection(threadId);
      assert.isTrue(turnItems.some((item) => item.type === "run_interrupt_request"));
    }).pipe(Effect.scoped),
  );

  /** A call over a link below full access, whose headers name the thread and job it is made for. */
  const overFencedLink = (
    sessionId: string,
    senderJob: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
    depth = 0,
  ) =>
    ({
      ...agentIn(lead),
      requestNamespace: `client:${sessionId}`,
      thread: undefined,
      client: {
        sessionId,
        label: sessionId,
        access: "auto",
        linked: true,
        senderThread: {
          environmentId: farEnvironmentId,
          threadId: ThreadId.make("far-lead"),
          title: "Far",
        },
        senderJob: { ...senderJob, depth },
      },
    }) satisfies McpInvocationContext.McpInvocationScope;

  it.effect("a fenced link stops only its own part of a linked job", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 8 });
      const job = { environmentId: farEnvironmentId, threadId: ThreadId.make("far-lead") };
      const launched = yield* server.ok(
        "mesh_thread_launch",
        { projectId, title: "Far work", message: "Go", clientRequestId: "far" },
        overFencedLink("link-a", job),
      );
      const threadId = ThreadId.make(launched.threadId);
      yield* server.prepared(threadId);
      yield* server.started(threadId);
      const { helperPlaces } = server.orchestrator;
      const begin = helperPlaces.beginJobStop;
      let begun = 0;
      Object.assign(helperPlaces, {
        beginJobStop: (...args: Parameters<typeof begin>) => {
          begun += 1;
          return begin(...args);
        },
      });
      const stop = { threadId: job.threadId, job, clientRequestId: "stop-far-job" };

      // A refused caller never begins the stop, which would refuse the job new helpers.
      yield* server.refusal("mesh_thread_interrupt", stop);
      assert.strictEqual(begun, 0);

      yield* server.refusal("mesh_thread_interrupt", stop, overFencedLink("link-b", job));
      yield* server.worker.drain();
      assert.isFalse(server.interrupted.has(threadId));

      yield* server.ok("mesh_thread_interrupt", stop, overFencedLink("link-a", job));
      yield* server.worker.drain();
      assert.isTrue(server.interrupted.has(threadId));
    }).pipe(Effect.scoped),
  );

  it.effect("a computer passing a job's stop on stops only what its own link started", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 8 });
      const job = { environmentId: farEnvironmentId, threadId: ThreadId.make("far-lead") };
      /** A full-access link from `environment`, whose thread works for the far lead's job. */
      const linkFrom = (sessionId: string, environment: EnvironmentId) => {
        const scope = overFencedLink(sessionId, job);
        return {
          ...scope,
          client: {
            ...scope.client,
            access: "full-access",
            senderThread: { ...scope.client.senderThread, environmentId: environment },
          },
        } satisfies McpInvocationContext.McpInvocationScope;
      };
      const passer = linkFrom("passer", EnvironmentId.make("environment:passer"));
      const launch = Effect.fnUntraced(function* (key: string, scope: typeof passer) {
        const launched = yield* server.ok(
          "mesh_thread_launch",
          { projectId, title: key, message: `Do ${key}`, clientRequestId: key },
          scope,
        );
        const threadId = ThreadId.make(launched.threadId);
        yield* server.prepared(threadId);
        yield* server.started(threadId);
        return threadId;
      });
      const direct = yield* launch("direct", linkFrom("lead-link", farEnvironmentId));
      const passed = yield* launch("passed", passer);
      const stop = { threadId: job.threadId, job, clientRequestId: "stop-far-job" };

      // A link with nothing of the job here changes nothing.
      const nothing = yield* server.ok(
        "mesh_thread_interrupt",
        stop,
        linkFrom("stranger", EnvironmentId.make("environment:stranger")),
      );
      yield* server.worker.drain();
      assert.propertyVal(nothing, "status", "no_active_run");
      assert.strictEqual(server.interrupted.size, 0);

      const answer = yield* server.ok("mesh_thread_interrupt", stop, passer);
      yield* server.worker.drain();
      assert.propertyVal(answer, "status", "interrupt_requested");
      assert.isTrue(server.interrupted.has(passed));
      assert.isFalse(server.interrupted.has(direct));
    }).pipe(Effect.scoped),
  );

  it.effect("a fenced link joins a job here only once that job started work elsewhere", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 2 });
      const launch = (key: string) =>
        server.ok(
          "mesh_thread_launch",
          { projectId, title: key, message: `Do ${key}`, clientRequestId: key },
          overFencedLink("link-a", { environmentId, threadId: lead }, 1),
        );
      const { helperPlaces } = server.orchestrator;
      const stray = yield* launch("stray");
      assert.notStrictEqual(
        (yield* helperPlaces.jobOf(ThreadId.make(stray.threadId))).threadId,
        lead,
      );

      yield* server.delegate(lead, "local");
      yield* yield* helperPlaces.hold("sent", lead);
      const back = yield* launch("back");
      assert.deepEqual(yield* helperPlaces.jobOf(ThreadId.make(back.threadId)), {
        threadId: lead,
        depth: 2,
      });
      assert.match(yield* server.refusal("delegate_task", server.task("one-more")), RUNNING);
    }).pipe(Effect.scoped),
  );

  it.effect("a job that sent work elsewhere is still known after a restart", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* checkpointWorkspace("sent-job-restart");
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "sent-job-home-" });
      const persisted = { cwd, home, database: path.join(home, "state.sqlite") };
      yield* Effect.gen(function* () {
        const { helperPlaces } = (yield* makeServer({ persisted })).orchestrator;
        assert.isFalse(yield* helperPlaces.startedElsewhere(lead));
        yield* yield* helperPlaces.hold("sent", lead);
      }).pipe(Effect.scoped);
      const { helperPlaces } = (yield* makeServer({ persisted: { ...persisted, reopen: true } }))
        .orchestrator;
      assert.isTrue(yield* helperPlaces.startedElsewhere(lead));
      assert.isFalse(yield* helperPlaces.startedElsewhere(ThreadId.make("thread:other")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("Stop whole job stops the lead and its helpers, and nothing of another job", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({ maxRunningHelpers: 8 });
      const helper = yield* server.delegate(lead, "helper");
      const nested = yield* server.delegate(helper.threadId, "nested");
      const otherLead = ThreadId.make("thread:other-lead");
      yield* server.startChat(otherLead);
      const other = yield* server.delegate(otherLead, "other-helper");
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      // Holds the stop just after it has begun, while the helpers still run.
      const { helperPlaces } = server.orchestrator;
      const begin = helperPlaces.beginJobStop;
      Object.assign(helperPlaces, {
        beginJobStop: (id: ThreadId) =>
          begin(id).pipe(
            Effect.tap(() => Deferred.succeed(reached, undefined)),
            Effect.tap(() => Deferred.await(release)),
          ),
      });

      yield* server.stopJob(lead);
      const stopping = yield* Effect.forkChild(server.worker.drain());
      yield* Deferred.await(reached);
      const threads = yield* server.threadCount;
      assert.match(
        yield* server.refusal(
          "delegate_task",
          server.task("during-stop"),
          agentIn(helper.threadId),
        ),
        /job is stopping/,
      );
      assert.strictEqual(yield* server.threadCount, threads);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(stopping);

      assert.deepEqual(
        [...server.interrupted].sort(),
        [lead, helper.threadId, nested.threadId].sort(),
      );
      for (const threadId of [otherLead, other.threadId]) {
        const { runs } = yield* server.orchestrator.getThreadProjection(threadId);
        assert.strictEqual(runs.at(-1)!.status, "running");
      }
    }).pipe(Effect.scoped),
  );

  it.effect("Stop whole job finds a finished reply whose command still runs", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({});
      const { threadId } = yield* server.delegate(lead, "background");
      yield* server.ran(threadId, "pnpm dev", 0, "running");
      yield* server.endTurn(threadId);
      const { runs, turnItems } = yield* server.orchestrator.getThreadProjection(threadId);
      assert.strictEqual(runs.at(-1)!.status, "completed");
      assert.isTrue(turnItems.some((item) => item.status === "running"));

      assert.deepEqual(yield* server.orchestrator.helperPlaces.localWorkingMembers(lead), [
        threadId,
      ]);
      yield* server.stopJob(lead);
      yield* server.worker.drain();
      const stopped = yield* server.orchestrator.getThreadProjection(threadId);
      assert.isFalse(stopped.turnItems.some((item) => item.status === "running"));
    }).pipe(Effect.scoped),
  );

  it.effect("takes helpers again after a whole-job stop is interrupted as it begins", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({});
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const { helperPlaces } = server.orchestrator;
      const begin = helperPlaces.beginJobStop;
      Object.assign(helperPlaces, {
        beginJobStop: (id: ThreadId) =>
          begin(id).pipe(
            Effect.tap(() => Deferred.succeed(reached, undefined)),
            Effect.tap(() => Deferred.await(release)),
          ),
      });
      yield* server.stopJob(lead);
      const stopping = yield* Effect.forkChild(server.worker.drain());
      yield* Deferred.await(reached);
      const interrupting = yield* Effect.forkChild(Fiber.interrupt(stopping));
      yield* Effect.yieldNow;
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(interrupting);

      Object.assign(helperPlaces, { beginJobStop: begin });
      yield* helperPlaces.assertRoom(lead, 1);
    }).pipe(Effect.scoped),
  );

  it.effect("says in the lead's chat that an accepted Stop whole job gave up", () =>
    Effect.gen(function* () {
      const server = yield* makeServer({});
      yield* server.delegate(lead, "helper");
      Object.assign(server.orchestrator.helperPlaces, {
        localWorkingMembers: () => Effect.die("stop failed"),
      });
      const failures = server.orchestrator
        .getThreadProjection(lead)
        .pipe(
          Effect.map(({ turnItems }) =>
            turnItems.flatMap((item) => (item.type === "error" ? [item.title] : [])),
          ),
        );

      yield* server.stopJob(lead);
      yield* server.worker.drain();
      // The first failure is retried, and says nothing yet.
      assert.deepEqual(yield* failures, []);
      for (let attempt = 1; attempt < 5; attempt++) {
        yield* TestClock.adjust("1 minute");
        yield* server.worker.drain();
      }
      assert.deepEqual(yield* failures, ["Could not stop the whole job"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "whole-job stop finds only its own active helpers and refuses new helpers while stopping",
    () =>
      Effect.gen(function* () {
        const server = yield* makeServer({ maxRunningHelpers: 8 });
        const otherLead = ThreadId.make("other-job");
        yield* server.startChat(otherLead);
        const helper = yield* server.delegate(lead, "our-helper");
        const other = yield* server.delegate(otherLead, "other-helper");
        const { helperPlaces } = server.orchestrator;
        assert.deepEqual(yield* helperPlaces.localWorkingMembers(lead), [helper.threadId]);
        yield* Effect.acquireUseRelease(
          helperPlaces.beginJobStop(lead),
          () =>
            Effect.gen(function* () {
              assert.match(
                yield* server.refusal("delegate_task", server.task("during-stop")),
                /job is stopping/,
              );
              assert.deepEqual(yield* helperPlaces.localWorkingMembers(otherLead), [
                other.threadId,
              ]);
              yield* server.delegate(otherLead, "independent");
            }),
          (release) => release,
        );
        yield* server.delegate(lead, "after-stop");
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
