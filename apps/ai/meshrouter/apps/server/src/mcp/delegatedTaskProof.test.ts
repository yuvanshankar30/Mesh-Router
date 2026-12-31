import { assert, describe, it } from "@effect/vitest";
import { CheckpointScopeId, RunId, ThreadId, TurnItemId } from "@meshrouter/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@meshrouter/contracts/orchestrationV2";
import type { OrchestratorMcpTaskVerification } from "@meshrouter/contracts/orchestratorMcp";
import * as DateTime from "effect/DateTime";

import { makeCheckpoint, makeCheckpointScope } from "../../testkit/CheckpointFixtures.ts";
import { makeRun, makeTurnItem } from "../../testkit/PersistenceFixtures.ts";
import { taskVerification } from "./delegatedTaskProof.ts";

const now = DateTime.makeUnsafe("2026-01-01T00:00:00Z");
const threadId = ThreadId.make("thread:proof-child");
const runId = RunId.make("run:proof-child");
const run = makeRun(threadId, runId, now);

const command = (
  ordinal: number,
  input: string,
  result: {
    readonly exitCode?: number;
    readonly status?: OrchestrationV2TurnItem["status"];
    readonly toolNonExecutionKind?: string;
    /** Null: the provider did not say where it ran. */
    readonly cwd?: string | null;
  },
) => {
  const { cwd = "/repo", ...rest } = result;
  return makeTurnItem(threadId, TurnItemId.make(`item:${ordinal}`), now, {
    type: "command_execution",
    runId,
    ordinal,
    input,
    ...(cwd === null ? {} : { cwd }),
    ...rest,
  });
};
const edit = (ordinal: number, status: OrchestrationV2TurnItem["status"] = "completed") =>
  makeTurnItem(threadId, TurnItemId.make(`item:${ordinal}`), now, {
    type: "file_change",
    runId,
    ordinal,
    fileName: "src/a.ts",
    status,
  });

const verify = (
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  options: {
    readonly status?: "completed" | "failed" | "cancelled";
    readonly folder?: string | null;
    /** Items of a run the child started after the answer. */
    readonly later?: ReadonlyArray<OrchestrationV2TurnItem>;
  } = {},
) =>
  taskVerification({
    status: options.status ?? "completed",
    checks: ["pnpm test"],
    evidence: {
      runs: [run],
      turnItems: [...turnItems, ...(options.later ?? [])],
      checkpoints: [],
      checkpointScopes: [],
      folder: options.folder === undefined ? "/repo/" : options.folder,
      laterRuns: options.later === undefined ? [] : [laterRun],
    },
  });

const passed = { exitCode: 0 };
const laterRunId = RunId.make("run:proof-child-later");
const laterRun = makeRun(threadId, laterRunId, now);
const laterEdit = { ...edit(9), runId: laterRunId };

describe("taskVerification", () => {
  it.each<
    [
      name: string,
      state: OrchestratorMcpTaskVerification["state"],
      items: ReadonlyArray<OrchestrationV2TurnItem>,
      status?: "completed" | "failed" | "cancelled",
    ]
  >([
    ["the check exited 0", "verified", [edit(1), command(2, "pnpm test", passed)]],
    ["Codex ran it in its shell", "verified", [command(1, "/bin/zsh -lc 'pnpm test'", passed)]],
    [
      "it passed after a failure",
      "verified",
      [command(1, "pnpm test", { exitCode: 1, status: "failed" }), command(2, "pnpm test", passed)],
    ],
    ["a later edit was refused", "verified", [command(1, "pnpm test", passed), edit(2, "failed")]],
    [
      "only reading followed it",
      "verified",
      [command(1, "pnpm test", passed), command(2, "git diff --stat", passed)],
    ],
    ["the check exited 1", "failed", [command(1, "pnpm test", { exitCode: 1, status: "failed" })]],
    [
      "it failed after a pass",
      "failed",
      [command(1, "pnpm test", passed), command(2, "pnpm test", { exitCode: 1 })],
    ],
    ["the task itself failed", "failed", [command(1, "pnpm test", passed)], "failed"],
    ["nothing ran", "unverified", []],
    ["its exit code was masked", "unverified", [command(1, "pnpm test || true", passed)]],
    ["the words only join up to it", "unverified", [command(1, `sh -c "pnpm" " test"`, passed)]],
    ["the outer shell changes it", "unverified", [command(1, 'sh -c "pnpm test$X"', passed)]],
    ["no exit code was reported", "unverified", [command(1, "pnpm test", {})]],
    [
      "permission was refused",
      "unverified",
      [
        command(1, "pnpm test", {
          exitCode: 1,
          status: "failed",
          toolNonExecutionKind: "declined",
        }),
      ],
    ],
    ["it still runs", "unverified", [command(1, "pnpm test", { status: "running" })]],
    ["files changed after it", "unverified", [command(1, "pnpm test", passed), edit(2)]],
    [
      "a command that may write followed it",
      "unverified",
      [command(1, "pnpm test", passed), command(2, "sed -i s/a/b/ src/a.ts", passed)],
    ],
    [
      "a redirect followed it",
      "unverified",
      [command(1, "pnpm test", passed), command(2, "cat a > src/a.ts", passed)],
    ],
    ["the task was cancelled", "unverified", [command(1, "pnpm test", passed)], "cancelled"],
  ])("%s: %s", (_name, state, items, status) => {
    assert.equal(verify(items, status === undefined ? {} : { status }).state, state);
  });

  it.each([
    ["it ran in another folder", { folder: "/elsewhere" }, {}],
    ["the task's folder is unknown", { folder: null }, {}],
    ["the child edited in a later run", { later: [laterEdit] }, {}],
    ["the command's folder was not recorded", {}, { cwd: null }],
  ])("%s: unverified", (_name, options, ran) => {
    assert.equal(
      verify([command(1, "pnpm test", { ...passed, ...ran })], options).state,
      "unverified",
    );
  });

  it.each<[before: string, state: OrchestratorMcpTaskVerification["state"]]>([
    ["cd /repo && git status", "verified"],
    ["cd /elsewhere", "unverified"],
    ["bash -lc 'pushd packages/web'", "unverified"],
  ])("in the chat's work folder after `%s`: %s", (before, state) => {
    const assumed = makeTurnItem(threadId, TurnItemId.make("item:2"), now, {
      type: "command_execution",
      runId,
      ordinal: 2,
      input: "pnpm test",
      cwd: "/repo",
      cwdAssumed: true,
      exitCode: 0,
    });
    assert.equal(verify([command(1, before, passed), assumed]).state, state);
  });

  it("says what each check did and which ones nobody ran", () => {
    const result = taskVerification({
      status: "completed",
      checks: ["pnpm test", "pnpm lint"],
      evidence: {
        runs: [run],
        turnItems: [command(1, "pnpm test", passed)],
        checkpoints: [],
        checkpointScopes: [],
        folder: "/repo",
        laterRuns: [],
      },
    });
    assert.equal(result.state, "unverified");
    assert.deepEqual(result.checks, [
      { command: "pnpm test", outcome: "passed", exitCode: 0, itemId: TurnItemId.make("item:1") },
      {
        command: "pnpm lint",
        outcome: "not_checked",
        reason: "MeshRouter did not see the child run this exact command on its own.",
      },
    ]);
  });

  it("lists changed files from the task's own Git snapshots, else from its edit tools", () => {
    assert.deepEqual(verify([edit(1)]).filesChanged, ["src/a.ts"]);
    assert.isNull(verify([]).filesChanged);

    const root = CheckpointScopeId.make("scope:root");
    const nested = CheckpointScopeId.make("scope:api");
    const file = (path: string) => ({ path, kind: "modified", additions: 1, deletions: 0 });
    const result = taskVerification({
      status: "completed",
      checks: [],
      evidence: {
        runs: [run],
        turnItems: [],
        folder: null,
        laterRuns: [],
        checkpointScopes: [
          makeCheckpointScope(threadId, root, now),
          makeCheckpointScope(threadId, nested, now, {
            kind: "manual",
            label: "api",
            repositoryPath: "/repo/api",
          }),
        ],
        checkpoints: [
          makeCheckpoint(threadId, root, 1, now, { runId, files: [file("b.ts")] }),
          makeCheckpoint(threadId, nested, 1, now, { runId, files: [file("c.ts")] }),
          makeCheckpoint(threadId, root, 2, now, {
            runId: RunId.make("run:another-task"),
            files: [file("other.ts")],
          }),
        ],
      },
    });
    assert.deepEqual(result, {
      state: "unverified",
      checks: [],
      filesChanged: ["b.ts", "api/c.ts"],
    });
  });
});
