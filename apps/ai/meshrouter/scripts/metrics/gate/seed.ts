#!/usr/bin/env node
// Writes a made-up MeshRouter home for gate-metrics.ts: many projects, many chats and one very
// long chat. Everything is generated here; no real chat or database is read.
//   node scripts/metrics/gate/seed.ts <new-dir> [chats] [projects] [longTurns]
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@meshrouter/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@meshrouter/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import { defaultDataHomes } from "@meshrouter/shared/dataHome";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";

import * as EventSink from "../../../apps/server/src/orchestration-v2/EventSink.ts";
import * as ProjectStore from "../../../apps/server/src/orchestration-v2/ProjectStore.ts";
import * as RuntimeLayer from "../../../apps/server/src/orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../../../apps/server/src/persistence/Sqlite.ts";
import { LONG_THREAD_ID, PROVIDER_INSTANCE, projectIdOf } from "./fixture.ts";

class SeedError extends Schema.TaggedError<SeedError>()("SeedError", {
  message: Schema.String,
}) {}

const DRIVER = ProviderDriverKind.make("acpRegistry");
const INSTANCE = ProviderInstanceId.make(PROVIDER_INSTANCE);
const MODEL_SELECTION = { instanceId: INSTANCE, model: "bench-stream" };
const MINUTE_MS = 60_000;

const VERBS = ["Fix", "Add", "Check", "Rename", "Speed up", "Test", "Remove", "Explain"];
const THINGS = [
  "the login form",
  "retry on a lost connection",
  "the export button",
  "date parsing",
  "the settings page",
  "image upload limits",
  "a slow query",
  "the release notes",
  "keyboard shortcuts",
  "the error banner",
  "search ranking",
];
const WORDS =
  "the change reads each module and compares it with the last step then writes down what moved so the next person can follow why this value is kept here and when it may be dropped".split(
    " ",
  );

/** Repeatable text whose words vary, so it compresses about like prose instead of like one line. */
const prose = (seed: number, words: number) => {
  let state = (seed * 2_654_435_761 + 1) >>> 0;
  const out: string[] = [];
  for (let index = 0; index < words; index++) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    const word = WORDS[(state >>> 16) % WORDS.length] ?? "the";
    out.push(index % 9 === 8 ? `${word} (${(state >>> 8).toString(36)})` : word);
    if (index % 60 === 59) out.push("\n\n");
  }
  return out.join(" ");
};

const threadCreated = (
  threadId: ThreadId,
  projectId: ProjectId,
  title: string,
  at: DateTime.Utc,
  branch: string | null = null,
  lastVisitedAt = at,
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`created:${threadId}`),
  type: "thread.created",
  threadId,
  occurredAt: at,
  payload: {
    id: threadId,
    projectId,
    title,
    providerInstanceId: INSTANCE,
    modelSelection: MODEL_SELECTION,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt,
    deletedAt: null,
  },
});

interface TurnOutcome {
  readonly status?: "completed" | "failed";
  /** Lines the turn changed, saved as its checkpoint. */
  readonly lines?: readonly [additions: number, deletions: number];
}

/** One finished turn: a prompt, `tools` tool rows and an answer. */
const turnEvents = (
  threadId: ThreadId,
  turn: number,
  tools: number,
  answerWords: number,
  at: DateTime.Utc,
  { status = "completed", lines }: TurnOutcome = {},
): ReadonlyArray<OrchestrationV2DomainEvent> => {
  const key = `${threadId}:${turn}`;
  const seed = [...key].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);
  const runId = RunId.make(`run:thread:${threadId}:ordinal:${turn + 1}`);
  const nodeId = NodeId.make(`node:run:${encodeURIComponent(runId)}:root`);
  const common = {
    threadId,
    runId,
    nodeId,
    driver: DRIVER,
    providerInstanceId: INSTANCE,
    occurredAt: at,
  };
  const messageId = (role: "user" | "assistant") => MessageId.make(`message:${key}:${role}`);
  const run = {
    id: runId,
    threadId,
    ordinal: turn + 1,
    providerInstanceId: INSTANCE,
    modelSelection: MODEL_SELECTION,
    providerThreadId: null,
    userMessageId: messageId("user"),
    rootNodeId: nodeId,
    activeAttemptId: null,
    status: "running" as const,
    requestedAt: at,
    startedAt: at,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  let ordinal = turn * 100;
  const item = (name: string, title: string | null) => {
    ordinal += 1;
    return {
      id: TurnItemId.make(`turn-item:${key}:${name}`),
      threadId,
      runId,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed" as const,
      title,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
    };
  };
  const events: OrchestrationV2DomainEvent[] = [
    { ...common, id: EventId.make(`run:${key}`), type: "run.created", payload: run },
  ];
  const message = (role: "user" | "assistant", text: string) => {
    const id = messageId(role);
    const createdBy = role === "user" ? ("user" as const) : ("agent" as const);
    events.push(
      {
        ...common,
        id: EventId.make(`message:${key}:${role}`),
        type: "message.updated",
        payload: {
          id,
          threadId,
          runId,
          nodeId,
          role,
          text,
          attachments: [],
          streaming: false,
          createdAt: at,
          updatedAt: at,
          createdBy,
          creationSource: "web",
        },
      },
      {
        ...common,
        id: EventId.make(`message-item:${key}:${role}`),
        type: "turn-item.updated",
        payload:
          role === "user"
            ? {
                ...item(role, null),
                type: "user_message",
                createdBy,
                creationSource: "web",
                messageId: id,
                inputIntent: "turn_start",
                text,
                attachments: [],
              }
            : {
                ...item(role, null),
                type: "assistant_message",
                messageId: id,
                text,
                streaming: false,
              },
      },
    );
  };
  message("user", `Step ${turn + 1}: ${prose(seed, 25)}`);
  for (let tool = 0; tool < tools; tool++) {
    events.push({
      ...common,
      id: EventId.make(`tool:${key}:${tool}`),
      type: "turn-item.updated",
      payload: {
        ...item(`tool-${tool}`, `Run check ${tool + 1}`),
        type: "command_execution",
        input: `vp test run src/module-${turn}-${tool}.test.ts`,
        output: prose(seed + tool + 1, 300),
        exitCode: 0,
      },
    });
  }
  message("assistant", prose(seed + 99, answerWords));
  const checkpointId = lines === undefined ? null : CheckpointId.make(`checkpoint:${key}`);
  if (lines !== undefined && checkpointId !== null) {
    const scopeId = CheckpointScopeId.make(`scope:${threadId}:root`);
    if (turn === 0) {
      events.push({
        ...common,
        id: EventId.make(`scope:${key}`),
        type: "checkpoint-scope.created",
        payload: {
          id: scopeId,
          threadId,
          runId,
          nodeId,
          parentScopeId: null,
          providerThreadId: null,
          kind: "root_run",
          ordinalWithinParent: 0,
          advancesAppRunCount: true,
          cwd: "/bench",
          createdAt: at,
        },
      });
    }
    events.push({
      ...common,
      id: EventId.make(`checkpoint:${key}`),
      type: "checkpoint.captured",
      payload: {
        id: checkpointId,
        threadId,
        scopeId,
        runId,
        nodeId,
        parentCheckpointId: null,
        ordinalWithinScope: turn + 1,
        appRunOrdinal: turn + 1,
        ref: CheckpointRef.make(`refs/meshrouter/bench/${threadId}/${turn + 1}`),
        status: "ready",
        files: [
          {
            path: `src/module-${turn}.ts`,
            kind: "modified",
            additions: lines[0],
            deletions: lines[1],
          },
        ],
        capturedAt: at,
      },
    });
  }
  events.push({
    ...common,
    id: EventId.make(`done:${key}`),
    type: "run.updated",
    payload: { ...run, status, completedAt: at, checkpointId },
  });
  return events;
};

/** Chats whose rows say more than a title and a time: two with changed lines, one that failed. */
const SPECIAL_CHATS: Readonly<
  Record<
    number,
    { readonly branch: string | null; readonly turns: readonly [TurnOutcome, TurnOutcome] }
  >
> = {
  2: { branch: "retry-lost-connection", turns: [{ lines: [24, 3] }, { lines: [7, 1] }] },
  3: { branch: "export-button", turns: [{ lines: [1_200, 0] }, { lines: [4, 0] }] },
  4: { branch: null, turns: [{}, { status: "failed" }] },
};

const seed = Effect.fn("gateSeed.run")(function* (input: {
  readonly dir: string;
  readonly chats: number;
  readonly projects: number;
  readonly longTurns: number;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const dir = path.resolve(input.dir);
  const live = [
    ...(yield* defaultDataHomes(environment.HOME ?? environment.USERPROFILE ?? "/")),
    ...(environment.MESHROUTER_HOME ? [path.resolve(environment.MESHROUTER_HOME)] : []),
  ];
  const real = live.find((base) => dir === base || dir.startsWith(`${base}${path.sep}`));
  if (real !== undefined) {
    return yield* new SeedError({ message: `Refusing to write in ${real}.` });
  }
  if (yield* fs.exists(dir)) return yield* new SeedError({ message: `${dir} already exists.` });
  const database = path.join(dir, "base/userdata/statev2.sqlite");
  yield* fs.makeDirectory(path.dirname(database), { recursive: true });
  const now = yield* DateTime.now;

  yield* Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const store = yield* ProjectStore.ProjectStoreV2;
    const createdAt = DateTime.formatIso(DateTime.subtract(now, { days: 30 }));
    for (let index = 0; index < input.projects; index++) {
      const workspaceRoot = path.join(dir, "projects", `project-${index + 1}`);
      yield* fs.makeDirectory(workspaceRoot, { recursive: true });
      yield* fs.writeFileString(path.join(workspaceRoot, "README.md"), `# Project ${index + 1}\n`);
      const projectId = ProjectId.make(projectIdOf(index));
      yield* store.apply({
        aggregateKind: "project",
        aggregateId: projectId,
        sequence: index + 1,
        eventId: EventId.make(`created:${projectId}`),
        type: "project.created",
        occurredAt: createdAt,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        payload: {
          projectId,
          title: `Project ${index + 1}`,
          workspaceRoot,
          defaultModelSelection: MODEL_SELECTION,
          scripts: [],
          createdAt,
          updatedAt: createdAt,
        },
      });
    }

    // Inside the 7 days after which a chat leaves the sidebar's live list: the heaviest case.
    const spreadMs = (6 * 24 * 60 * MINUTE_MS) / Math.max(1, input.chats);
    for (let index = 0; index < input.chats - 1; index++) {
      const threadId = ThreadId.make(`bench-chat-${index + 1}`);
      const at = DateTime.subtract(now, { milliseconds: Math.round(spreadMs * (index + 1)) });
      const title = `${VERBS[index % VERBS.length]} ${THINGS[index % THINGS.length]} ${index + 1}`;
      const special = SPECIAL_CHATS[index + 1];
      const projectId = ProjectId.make(projectIdOf(index % input.projects));
      // A chat only says it failed when nobody has opened it since.
      const failed = special?.turns.some((turn) => turn.status === "failed") === true;
      const visited = failed ? DateTime.subtract(at, { minutes: 1 }) : at;
      const events = [
        threadCreated(threadId, projectId, title, at, special?.branch, visited),
        ...turnEvents(threadId, 0, 2, 120, at, special?.turns[0]),
        ...turnEvents(threadId, 1, 2, 120, at, special?.turns[1]),
      ];
      yield* sink.write({ events });
    }

    const longId = ThreadId.make(LONG_THREAD_ID);
    const started = DateTime.subtract(now, { minutes: input.longTurns + 1 });
    yield* sink.write({
      events: [
        threadCreated(longId, ProjectId.make(projectIdOf(0)), "The very long chat", started),
      ],
    });
    for (let turn = 0; turn < input.longTurns; turn++) {
      const at = DateTime.add(started, { minutes: turn + 1 });
      yield* sink.write({ events: turnEvents(longId, turn, 8, 250, at) });
    }
  }).pipe(
    Effect.provide(
      Layer.mergeAll(RuntimeLayer.layerEventSink, ProjectStore.layer).pipe(
        Layer.provideMerge(SqlitePersistence.layerFromPath(database)),
      ),
    ),
  );
  const { size } = yield* fs.stat(database);
  yield* Console.log(
    `${input.chats} chats in ${input.projects} projects, ${input.longTurns} turns in the long one, ${Math.round(Number(size) / 1e6)} MB`,
  );
});

const Count = Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1));
const count = (name: string, fallback: number) =>
  Argument.String(name).pipe(Argument.withSchema(Count), Argument.withDefault(fallback));

const command = Command.make("gate-seed", {
  dir: Argument.String("dir"),
  chats: count("chats", 480),
  projects: count("projects", 25),
  longTurns: count("long-turns", 400),
}).pipe(Command.withHandler(seed));

Command.run(command, { version: "1" }).pipe(
  Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
  NodeRuntime.runMain,
);
