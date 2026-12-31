import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { AuthMcpClientAccess } from "@meshrouter/contracts/auth";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@meshrouter/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@meshrouter/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { checkpointWorkspace } from "@meshrouter/provider-testing/replayWorkspace";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as PeerLinks from "./PeerLinks.ts";
import { descriptorOf, linkTo, servePeer } from "./PeerLinks.testkit.ts";

// Three computers, each with its real orchestrator, tools and /mcp behind real OAuth on a socket
// of its own: the lead's agent starts a chat on the second, whose agent starts one on the third,
// or back on the lead's computer. Then the lead stops the whole job.

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.4" };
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
  clientInfo: { name: "linked-job-stop-test", version: "1.0.0" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "linked-job-stop-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

/** What a restart keeps: the database, the data folder and the checkout. */
interface Kept {
  readonly database: string;
  readonly home: string;
  readonly cwd: string;
  readonly reopen?: boolean;
}

const makeComputer = Effect.fn("makeComputer")(function* (name: string, kept?: Kept) {
  const environmentId = EnvironmentId.make(`environment-${name}`);
  const descriptor = descriptorOf(environmentId, name, { runScopedThreadWait: true });
  const projectId = ProjectId.make(`project:${name}`);
  const cwd = kept?.cwd ?? (yield* checkpointWorkspace(`job-stop-${name}`));
  const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
  const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId,
    driver,
    model: modelSelection.model,
    cwd,
    capabilities: CodexProviderCapabilities,
    turns,
    // As a provider does: the stopped turn ends.
    onInterrupt: ({ providerThread, providerTurnId }) => {
      const stopped = turns.findLast(({ turn }) => turn.providerThread.id === providerThread.id);
      if (stopped === undefined) return Effect.void;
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
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: `job-stop-${name}-`,
    name: `job-stop-${name}`,
    adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
    providerRegistry: ProviderRegistryMock.layer([provider]),
    environmentDescriptor: descriptor,
    runEffectWorker: true,
    ...(kept === undefined
      ? {}
      : {
          home: kept.home,
          databaseLayer: SqlitePersistence.layerFromPath(kept.database).pipe(
            Layer.provide(NodeServices.layer),
          ),
        }),
  }).pipe(
    // Computers here are served on 127.0.0.1, so only `localhost` stands for this one.
    Layer.provide(Layer.succeed(PeerLinks.LoopbackHost, (host) => host === "localhost")),
  );
  const layerTools = Layer.mergeAll(
    McpHttpServer.layerOrchestratorToolkit,
    McpHttpServer.layerThreadToolkit,
    McpHttpServer.layerProjectRegistration,
  ).pipe(Layer.provide(ProviderRegistryMock.layer([provider])), Layer.provide(DocumentText.layer));
  const context = yield* Layer.build(
    layerTools.pipe(
      Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
      Layer.provideMerge(layerBase),
      Layer.fresh,
    ),
  );
  const orchestrator = Context.get(context, Orchestrator.OrchestratorV2);
  const threads = Context.get(context, ThreadManagement.ThreadManagementService);
  const server = Context.get(context, McpServer.McpServer);

  const http = yield* Layer.build(NodeHttpServer.layerTest.pipe(Layer.fresh));
  // The same tools over /mcp, on the same services but with their own MCP server.
  const peer = yield* servePeer(
    descriptor,
    layerTools.pipe(
      Layer.provide(Layer.succeedContext(Context.omit(McpServer.McpServer)(context))),
    ),
  ).pipe(Effect.provide(http));

  if (kept?.reopen !== true) {
    yield* Context.get(context, ProjectStore.ProjectStoreV2).apply({
      sequence: 1,
      eventId: EventId.make(`seed:${projectId}`),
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
        title: name,
        workspaceRoot: cwd,
        defaultModelSelection: modelSelection,
        scripts: [],
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    });
  }

  /** Waits, over everything so far and what comes, for this computer's thread to run. */
  const running = (threadId: ThreadId) =>
    orchestrator.streamDomainEventsFrom(0).pipe(
      Stream.filter(
        (event: OrchestrationV2DomainEvent) =>
          event.type === "provider-turn.updated" &&
          event.threadId === threadId &&
          event.payload.status === "running",
      ),
      Stream.take(1),
      Stream.runDrain,
    );

  const agent = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
    environmentId,
    requestNamespace: `provider-session:${name}:${threadId}`,
    thread: {
      threadId,
      providerSessionId: `provider-session:${threadId}`,
      providerInstanceId: instanceId,
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  });

  const call = (
    tool: string,
    args: Record<string, unknown>,
    scope: McpInvocationContext.McpInvocationScope,
  ) =>
    server
      .callTool({ name: tool, arguments: args })
      .pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
      );

  return {
    name,
    environmentId,
    projectId,
    orchestrator,
    threads,
    links: Context.get(context, PeerLinks.PeerLinks),
    peer,
    agent,
    call,
    running,
    /** A person's chat leading the job, with its turn running. */
    startLead: Effect.gen(function* () {
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`create:${name}:lead`),
        threadId: lead,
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
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`say:${name}:lead`),
        threadId: lead,
        messageId: MessageId.make(`message:${name}:lead`),
        text: "Lead the work",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* running(lead);
    }),
    /** Whether a stop reached the thread's running turn. */
    told: (threadId: ThreadId) =>
      orchestrator
        .getThreadProjection(threadId)
        .pipe(
          Effect.map(({ turnItems }) =>
            turnItems.some((item) => item.type === "run_interrupt_request"),
          ),
        ),
    /** The lead's Stop whole job. */
    stopWholeJob: (id = "stop-job") =>
      threads.stopDelegatedTasks({
        threadId: lead,
        commandId: CommandId.make(`${name}:${id}`),
        wholeJob: true,
      }),
  };
});

type Computer = Effect.Success<ReturnType<typeof makeComputer>>;

const link = (from: Computer, to: Computer, access: AuthMcpClientAccess) =>
  linkTo(from.links, to.peer, access);

/** `from`'s agent in `thread` starts a chat on `to`, and waits for it to run there. */
const launch = Effect.fn("launch")(function* (
  from: Computer,
  thread: ThreadId,
  to: Computer,
  key: string,
) {
  const result = yield* from.call(
    "mesh_thread_launch",
    {
      environmentId: to.environmentId,
      projectId: to.projectId,
      title: key,
      message: `Do ${key}`,
      clientRequestId: key,
    },
    from.agent(thread),
  );
  assert.notStrictEqual(result.isError, true, JSON.stringify(result.content));
  const launched = ThreadId.make((result.structuredContent as { threadId: string }).threadId);
  yield* to.running(launched);
  return launched;
});

const run = <A, E>(test: Effect.Effect<A, E, Scope.Scope | FileSystem.FileSystem | Path.Path>) =>
  Effect.scoped(test).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.effect.each(["full-access", "auto"] as const)(
  "Stop whole job reaches a chat a helper started on a third computer over a %s link",
  (access) =>
    run(
      Effect.gen(function* () {
        const alpha = yield* makeComputer("alpha");
        const bravo = yield* makeComputer("bravo");
        const charlie = yield* makeComputer("charlie");
        // The lead's computer has no link to the third one.
        yield* link(alpha, bravo, "full-access");
        yield* link(bravo, charlie, access);
        yield* alpha.startLead;
        const helper = yield* launch(alpha, lead, bravo, "helper");
        const far = yield* launch(bravo, helper, charlie, "far");

        yield* alpha.stopWholeJob();

        assert.isTrue(yield* bravo.told(helper));
        assert.isTrue(yield* charlie.told(far));
      }),
    ),
);

it.effect("Stop whole job names a third computer that cannot be told", () =>
  run(
    Effect.gen(function* () {
      const alpha = yield* makeComputer("alpha");
      const bravo = yield* makeComputer("bravo");
      const charlie = yield* makeComputer("charlie");
      yield* link(alpha, bravo, "full-access");
      yield* link(bravo, charlie, "auto");
      yield* alpha.startLead;
      const helper = yield* launch(alpha, lead, bravo, "helper");
      yield* launch(bravo, helper, charlie, "far");
      // The third computer turns the second one's link off.
      for (const session of yield* charlie.peer.linkedSessions) {
        yield* charlie.peer.auth.revokeSession(session.sessionId);
      }

      const error = yield* Effect.flip(alpha.stopWholeJob());

      assert.deepInclude(error, { _tag: "LinkedJobStopError", unreached: ["charlie"] });
      assert.isTrue(yield* bravo.told(helper));
    }),
  ),
);

it.effect("Stop whole job names no computer that the lead's own one reached", () =>
  run(
    Effect.gen(function* () {
      const alpha = yield* makeComputer("alpha");
      const bravo = yield* makeComputer("bravo");
      const charlie = yield* makeComputer("charlie");
      yield* link(alpha, bravo, "full-access");
      yield* link(bravo, charlie, "auto");
      yield* alpha.startLead;
      const helper = yield* launch(alpha, lead, bravo, "helper");
      const far = yield* launch(bravo, helper, charlie, "far");
      // The second computer can't pass the stop on, but the lead's has a link of its own.
      for (const session of yield* charlie.peer.linkedSessions) {
        yield* charlie.peer.auth.revokeSession(session.sessionId);
      }
      yield* link(alpha, charlie, "full-access");

      yield* alpha.stopWholeJob();

      assert.isTrue(yield* bravo.told(helper));
      assert.isTrue(yield* charlie.told(far));
    }),
  ),
);

it.effect("Stop whole job ends on links that form a ring", () =>
  run(
    Effect.gen(function* () {
      const alpha = yield* makeComputer("alpha");
      const bravo = yield* makeComputer("bravo");
      const charlie = yield* makeComputer("charlie");
      yield* link(alpha, bravo, "full-access");
      yield* link(bravo, charlie, "full-access");
      yield* link(charlie, bravo, "full-access");
      yield* alpha.startLead;
      const helper = yield* launch(alpha, lead, bravo, "helper");
      const far = yield* launch(bravo, helper, charlie, "far");
      const back = yield* launch(charlie, far, bravo, "back");

      yield* alpha.stopWholeJob();

      assert.isTrue(yield* bravo.told(helper));
      assert.isTrue(yield* charlie.told(far));
      assert.isTrue(yield* bravo.told(back));
    }),
  ),
);

it.effect("Stop whole job reaches a chat sent back to the lead's computer after it restarted", () =>
  run(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "job-stop-restart-" });
      const kept: Kept = {
        home,
        database: path.join(home, "kept.sqlite"),
        cwd: yield* checkpointWorkspace("job-stop-alpha-kept"),
      };
      const bravo = yield* makeComputer("bravo");

      const before = yield* Scope.make();
      const alpha = yield* makeComputer("alpha", kept).pipe(Scope.provide(before));
      yield* link(alpha, bravo, "full-access");
      yield* alpha.startLead;
      const helper = yield* launch(alpha, lead, bravo, "helper");
      yield* Scope.close(before, Exit.void);

      const restarted = yield* makeComputer("alpha", { ...kept, reopen: true });
      // Below full access, the lead's computer believes the job began there only if it sent work.
      yield* link(bravo, restarted, "auto");
      const back = yield* launch(bravo, helper, restarted, "back");

      yield* restarted.stopWholeJob();

      assert.isTrue(yield* bravo.told(helper));
      assert.isTrue(yield* restarted.told(back));
    }),
  ),
);

it.effect(
  "a link below full access cannot have another computer's work stopped through this one",
  () =>
    run(
      Effect.gen(function* () {
        const alpha = yield* makeComputer("alpha");
        const bravo = yield* makeComputer("bravo");
        const charlie = yield* makeComputer("charlie");
        yield* link(alpha, bravo, "full-access");
        yield* link(bravo, charlie, "full-access");
        yield* alpha.startLead;
        const helper = yield* launch(alpha, lead, bravo, "helper");
        const far = yield* launch(bravo, helper, charlie, "far");

        // Another link, which names the lead's computer as its sender.
        const result = yield* bravo.call(
          "mesh_thread_interrupt",
          {
            threadId: lead,
            job: { environmentId: alpha.environmentId, threadId: lead },
            clientRequestId: "not-the-lead",
          },
          {
            environmentId: bravo.environmentId,
            requestNamespace: "client:other",
            thread: undefined,
            client: {
              sessionId: "other",
              label: "Other",
              access: "auto",
              linked: true,
              senderThread: { environmentId: alpha.environmentId, threadId: lead, title: "Lead" },
            },
            capabilities: new Set(["orchestration"]),
            issuedAt: 1,
          },
        );

        assert.isTrue(result.isError);
        assert.isFalse(yield* bravo.told(helper));
        assert.isFalse(yield* charlie.told(far));
      }),
    ),
);
