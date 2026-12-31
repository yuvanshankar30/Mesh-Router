import {
  EnvironmentId,
  NodeId,
  ProviderThreadId,
  RunId,
  ThreadId,
} from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@meshrouter/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../environment/scoped.ts";
import {
  buildJobLeadRow,
  buildJobTree,
  canStopWholeJob,
  decodeJobAgentTokenState,
  encodeJobAgentTokenState,
  failedAgentThreads,
  jobAgentTokenSource,
  jobNodeElapsedMs,
  jobOutcomeCounts,
  jobTotals,
  lastReportedContextTokens,
  planJobStop,
  resolveJobAgentFacts,
  resolveJobLeadThreadId,
  resolveJobLeadRef,
  mergeJobOverviewRows,
  resumesAfterLimit,
  rowTokenReport,
  jobLeadOverviewRow,
} from "./jobTree.ts";
import { type EnvironmentThreadShell, presentThreadShell } from "./models.ts";
import { v2Now, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "./threadSubagents.ts";

const environmentId = EnvironmentId.make("environment");
const root = { environmentId, threadId: ThreadId.make("chat") };

describe("resumesAfterLimit", () => {
  const nowMs = Date.parse("2026-12-27T12:00:00.000Z");
  const resetAt = "2026-12-27T13:00:00.000Z";
  const runId = RunId.make("run:limited");
  const limited: OrchestrationV2ThreadShell = {
    ...v2ThreadShell,
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: resetAt,
    latestRunId: runId,
  };
  const wait = { usageLimitRecoveryMode: "wait", usageLimitHandoverAccounts: [] } as const;
  const handover = {
    usageLimitRecoveryMode: "handover",
    usageLimitHandoverAccounts: [ProviderInstanceId.make("spare")],
  } as const;
  const armed = { ...limited, limitRecovery: { runId, resetAt, autoResume: true } };

  it("is true while a resume is armed or a handover may still come", () => {
    expect(resumesAfterLimit(armed, wait, nowMs)).toBe(true);
    // Past its reset, it waits for the next check or for a free place.
    expect(resumesAfterLimit(armed, undefined, Date.parse(resetAt) + 1)).toBe(true);
    expect(resumesAfterLimit(limited, handover, nowMs)).toBe(true);
  });

  it("is false once stopped, over, or when nothing would start it", () => {
    expect(resumesAfterLimit(limited, wait, nowMs)).toBe(false);
    expect(resumesAfterLimit(limited, handover, Date.parse(resetAt) + 1)).toBe(false);
    expect(resumesAfterLimit(limited, { ...handover, usageLimitHandoverAccounts: [] }, nowMs)).toBe(
      false,
    );
    expect(resumesAfterLimit({ ...armed, latestRunStopRequested: true }, handover, nowMs)).toBe(
      false,
    );
    expect(resumesAfterLimit({ ...armed, status: "completed" }, handover, nowMs)).toBe(false);
    expect(resumesAfterLimit({ ...armed, lastErrorClass: null }, handover, nowMs)).toBe(false);
  });
});

function agent(id: string, over: Partial<OrchestrationV2ThreadShell> = {}): EnvironmentThreadShell {
  return presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: ThreadId.make(id),
    status: "completed",
    ...over,
  });
}

const running = (id: string, over: Partial<OrchestrationV2ThreadShell> = {}) =>
  agent(id, {
    status: "running",
    activityRunStatus: "running",
    activityRunStartedAt: v2Now,
    activityTokensUsed: 100,
    ...over,
  });

const family = (entries: Record<string, ReadonlyArray<EnvironmentThreadShell>>) =>
  new Map(
    Object.entries(entries).map(([id, children]) => [
      scopedThreadKey({ environmentId, threadId: ThreadId.make(id) }),
      children,
    ]),
  );

const shape = (tree: ReturnType<typeof buildJobTree>) =>
  tree.nodes.map((node) => `${node.thread.id}:${node.depth}:${node.state}`);

const stopped = (tree: ReturnType<typeof buildJobTree>) =>
  planJobStop(tree).targets.map((target) => target.input.threadId);

/** A running task record of the chat, as the parent thread holds it. */
const record = (
  id: string,
  over: Partial<OrchestrationV2Subagent> = {},
): OrchestrationV2Subagent => ({
  id: NodeId.make(id),
  threadId: root.threadId,
  runId: null,
  parentNodeId: NodeId.make("node"),
  origin: "provider_native",
  createdBy: "agent",
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerThreadId: null,
  childThreadId: null,
  nativeTaskRef: null,
  prompt: "Do the thing",
  title: id,
  model: null,
  status: "running",
  result: null,
  startedAt: v2Now,
  completedAt: null,
  updatedAt: v2Now,
  ...over,
});

const rowsOf = (subagents: ReadonlyArray<OrchestrationV2Subagent>) =>
  deriveThreadSubagentsOverview({
    currentThreadId: root.threadId,
    projection: { runs: [], subagents },
    shells: [],
  }).rows;

describe("job tree", () => {
  it("merges linked descendants into the same ordered tree without duplicate scoped rows", () => {
    const remoteEnvironment = EnvironmentId.make("remote");
    const local = running("same");
    const remote = presentThreadShell(remoteEnvironment, {
      ...local.source,
      delegatedFrom: { ...root, title: "Lead" },
    });
    const nested = presentThreadShell(remoteEnvironment, {
      ...running("nested").source,
      lineage: {
        parentThreadId: remote.id,
        rootThreadId: remote.id,
        relationshipToParent: "subagent",
      },
    });
    const tree = buildJobTree(
      root,
      new Map([
        [scopedThreadKey(root), [local, remote]],
        [scopedThreadKey({ environmentId: remoteEnvironment, threadId: remote.id }), [nested]],
      ]),
    );
    const rows = mergeJobOverviewRows(tree, []);
    expect(rows.map((row) => [row.environmentId, row.childThreadId, row.depth])).toEqual([
      [environmentId, local.id, 0],
      [remoteEnvironment, remote.id, 0],
      [remoteEnvironment, nested.id, 1],
    ]);
    expect(jobLeadOverviewRow(running("chat")).stopTarget?.input).toEqual({
      threadId: root.threadId,
      stopDelegatedTasks: false,
    });
    expect(planJobStop(tree, [], { includeRoot: true }).targets).toEqual([
      { kind: "thread", environmentId, input: { threadId: root.threadId, wholeJob: true } },
    ]);
  });

  it("uses reported cumulative tokens for a provider's own agent, with or without a thread", () => {
    for (const childThreadId of [null, ThreadId.make("native-thread")]) {
      const row = rowsOf([
        record("native", { origin: "provider_native", totalTokens: 42_000, childThreadId }),
      ])[0]!;
      expect(rowTokenReport(row)).toEqual({ kind: "total", tokens: 42_000 });
    }
  });

  it("reads a flat job", () => {
    const tree = buildJobTree(root, family({ chat: [running("a"), agent("b")] }));
    expect(shape(tree)).toEqual(["a:1:running", "b:1:done"]);
    expect(jobTotals(tree)).toEqual({ running: 1, total: 2, tokens: null });
    expect(tree.nodes[0]!.model).toBe(v2ThreadShell.modelSelection.model);
    const started = Date.parse(tree.nodes[0]!.startedAt!);
    expect(jobNodeElapsedMs(tree.nodes[0]!, started + 5_000)).toBe(5_000);
  });

  it("follows helpers of helpers, and stops them parents first", () => {
    const tree = buildJobTree(
      root,
      family({ chat: [running("a")], a: [running("b")], b: [running("c"), agent("d")] }),
    );
    expect(shape(tree)).toEqual(["a:1:running", "b:2:running", "c:3:running", "d:3:done"]);
    expect(jobTotals(tree)).toEqual({ running: 3, total: 4, tokens: null });
    expect(stopped(tree)).toEqual(["a", "b", "c"]);
  });

  it("counts a row the tree has no shell for, once", () => {
    const tree = buildJobTree(root, family({ chat: [running("a")] }));
    const row = (id: string) =>
      ({ childThreadId: ThreadId.make(id), active: true }) as ThreadSubagentOverviewRow;
    expect(jobTotals(tree, [row("a"), row("unseen"), row("unseen")])).toMatchObject({
      running: 2,
      total: 2,
    });
  });

  it("cuts a loop", () => {
    const a = running("a");
    const tree = buildJobTree(
      root,
      family({ chat: [a], a: [running("b")], b: [a, agent("chat")] }),
    );
    expect(shape(tree)).toEqual(["a:1:running", "b:2:running"]);
  });

  it("keeps an agent of this family whose parent is missing, and no other", () => {
    const lineage = {
      parentThreadId: ThreadId.make("gone"),
      relationshipToParent: "subagent" as const,
      rootThreadId: root.threadId,
    };
    const tree = buildJobTree(
      root,
      family({
        gone: [running("orphan", { lineage })],
        elsewhere: [
          running("stranger", { lineage: { ...lineage, rootThreadId: ThreadId.make("other") } }),
        ],
      }),
    );
    expect(shape(tree)).toEqual(["orphan:1:running"]);
  });

  it("never stops a helper of a fork that is not listed, such as an archived one", () => {
    const under = (id: string, parent: string) =>
      running(id, {
        lineage: {
          parentThreadId: ThreadId.make(parent),
          relationshipToParent: "subagent",
          rootThreadId: root.threadId,
        },
      });
    const lost = [under("fork-helper", "fork"), under("fork-nested", "fork-helper")];
    const tree = buildJobTree(
      root,
      family({
        chat: [under("a", "chat")],
        fork: [lost[0]!],
        "fork-helper": [lost[1]!],
      }),
      new Map(lost.map((thread) => [thread.id, thread.source])),
    );
    expect(jobTotals(tree).running).toBe(3);
    expect(stopped(tree)).toEqual(["a"]);
    expect(planJobStop(tree).unstoppable).toBe(2);
  });

  it("counts and stops an agent that waits on its own background work", () => {
    const held = agent("held", {
      latestRunStartedAt: v2Now,
      latestRunCompletedAt: v2Now,
      pendingBackgroundTasks: [{ taskId: "build", kind: "command", awaited: true }],
    });
    const server = agent("server", {
      pendingBackgroundTasks: [{ taskId: "dev", kind: "command" }],
    });
    const tree = buildJobTree(root, family({ chat: [agent("a"), server], a: [held] }));
    expect(shape(tree)).toEqual(["a:1:done", "held:2:running", "server:1:done"]);
    expect(jobTotals(tree).running).toBe(1);
    expect(stopped(tree)).toEqual(["held"]);
    const started = Date.parse(tree.nodes[1]!.startedAt!);
    expect(jobNodeElapsedMs(tree.nodes[1]!, started + 5_000)).toBe(5_000);
  });

  it("reads a provider's own agents' tokens and failures from the chat's records", () => {
    const tree = buildJobTree(root, family({ chat: [running("app"), agent("native")] }));
    const rows = rowsOf([
      record("task-app", { childThreadId: ThreadId.make("app"), totalTokens: 7 }),
      record("task-native", {
        childThreadId: ThreadId.make("native"),
        status: "failed",
        completedAt: v2Now,
        totalTokens: 40,
      }),
      record("task-threadless", { totalTokens: 2 }),
    ]);
    // Only reported cumulative totalTokens are summed; context activityTokensUsed is never mixed in.
    expect(jobTotals(tree, rows)).toEqual({ running: 2, total: 3, tokens: 49 });
    expect([...failedAgentThreads(rows)]).toEqual(["native"]);
  });

  it("counts an agent whose own row is running, though its thread is not yet", () => {
    const native = agent("b", {
      creationSource: "provider",
      lineage: { ...v2ThreadShell.lineage, relationshipToParent: "subagent" },
    });
    const tree = buildJobTree(root, family({ chat: [agent("a"), native] }));
    const rows = rowsOf([
      record("task-a", { origin: "app_owned", childThreadId: ThreadId.make("a") }),
      record("task-b", { childThreadId: ThreadId.make("b"), workflow: { phases: [], agents: [] } }),
    ]);
    expect(rows.map((row) => row.active)).toEqual([true, true]);
    expect(jobTotals(tree, rows)).toEqual({ running: 2, total: 2, tokens: null });
    const plan = planJobStop(tree, rows);
    expect(plan.targets.map((target) => target.kind)).toEqual(["subagent"]);
    expect(plan.unstoppable).toBe(1);
  });

  it("has nothing to stop in a finished job", () => {
    const tree = buildJobTree(
      root,
      family({ chat: [agent("a")], a: [agent("b", { status: "failed" })] }),
    );
    expect(shape(tree)).toEqual(["a:1:done", "b:2:failed"]);
    expect(jobTotals(tree)).toEqual({ running: 0, total: 2, tokens: null });
    expect(planJobStop(tree)).toEqual({ targets: [], unstoppable: 0 });
  });

  it("stops through a row's own stop once, and counts what nothing can stop", () => {
    const native = running("native", {
      creationSource: "provider",
      lineage: { ...v2ThreadShell.lineage, relationshipToParent: "subagent" },
    });
    const tree = buildJobTree(root, family({ chat: [running("a"), native] }));
    const input = { threadId: root.threadId, subagentId: NodeId.make("node-a") };
    const row = {
      childThreadId: ThreadId.make("a"),
      subagent: null,
      active: true,
      stopTarget: { kind: "subagent", input },
    } as unknown as ThreadSubagentOverviewRow;
    const threadless = {
      childThreadId: null,
      subagent: null,
      active: true,
      stopTarget: null,
    } as unknown as ThreadSubagentOverviewRow;
    expect(planJobStop(tree, [row, threadless])).toEqual({
      targets: [{ kind: "subagent", input, environmentId }],
      unstoppable: 2,
    });
    expect(jobTotals(tree, [row, threadless])).toEqual({ running: 3, total: 3, tokens: null });
  });

  it("counts a provider's own agent as stopped with the thread it runs under", () => {
    const native = (id: string, parent: string) =>
      running(id, {
        creationSource: "provider",
        lineage: {
          parentThreadId: ThreadId.make(parent),
          relationshipToParent: "subagent",
          rootThreadId: root.threadId,
        },
      });
    const tree = buildJobTree(
      root,
      family({
        chat: [running("a"), native("direct", "chat"), agent("finished")],
        a: [native("under-a", "a")],
        "under-a": [native("deeper", "under-a")],
        direct: [native("under-direct", "direct")],
        finished: [native("left", "finished")],
      }),
    );
    expect(stopped(tree)).toEqual(["a"]);
    // Nothing stops "direct", "under-direct" and "left".
    expect(planJobStop(tree).unstoppable).toBe(3);
    // The same when the helper stops through its own row.
    const rows = rowsOf([
      record("task-a", { origin: "app_owned", childThreadId: ThreadId.make("a") }),
    ]);
    const plan = planJobStop(tree, rows);
    expect(plan.targets.map((target) => target.kind)).toEqual(["subagent"]);
    expect(plan.unstoppable).toBe(3);
  });

  it("leaves a fork's and a side chat's helpers out", () => {
    const rootThreadId = root.threadId;
    const branch = (id: string, parent: string, over = {}) =>
      running(id, {
        lineage: {
          ...v2ThreadShell.lineage,
          parentThreadId: ThreadId.make(parent),
          relationshipToParent: "subagent",
          rootThreadId,
          ...over,
        },
      });
    const others = [
      branch("fork", "chat", { relationshipToParent: "fork" }),
      branch("side", "chat", { relationshipToParent: "fork", sideChat: true }),
      // An archived helper of the fork: its own helper still belongs to the fork.
      branch("fork-old", "fork"),
      branch("chat-old", "chat"),
    ];
    const tree = buildJobTree(
      root,
      family({
        fork: [branch("fork-helper", "fork")],
        side: [branch("side-helper", "side")],
        "fork-old": [branch("fork-grandchild", "fork-old")],
        "chat-old": [branch("orphan", "chat-old")],
      }),
      new Map(others.map((thread) => [thread.id, thread.source])),
    );
    expect(shape(tree)).toEqual(["orphan:1:running"]);
    expect(stopped(tree)).toEqual(["orphan"]);
  });

  it("counts running agents that have no thread here and no stop", () => {
    const rows = rowsOf([
      record("threadless"),
      record("linked", {
        origin: "app_owned",
        remoteChild: {
          environmentId: EnvironmentId.make("linked"),
          threadId: ThreadId.make("far"),
        } as OrchestrationV2Subagent["remoteChild"],
      }),
      record("done", { status: "completed" }),
    ]);
    const tree = buildJobTree(root, family({}));
    expect(jobTotals(tree, rows).running).toBe(2);
    expect(planJobStop(tree, rows)).toEqual({ targets: [], unstoppable: 2 });
  });

  it("groups Stop all by Claude run without changing an individual stop", () => {
    const driver = ProviderDriverKind.make("claudeAgent");
    const rows = rowsOf(
      ["a", "b", "c"].map((id) =>
        record(id, {
          driver,
          // The later run recorded "b", but its owner's run stops it.
          ...(id === "b" ? { stopRunId: RunId.make("earlier") } : {}),
          runId: RunId.make(id === "a" ? "earlier" : "later"),
          nativeTaskRef: { driver, nativeId: id, strength: "strong" },
        }),
      ),
    );
    const plan = planJobStop(buildJobTree(root, family({})), rows);
    expect(plan.targets).toHaveLength(2);
    expect(
      plan.targets
        .map(({ input }) =>
          "stopAllForRun" in input
            ? [
                input.stopAllForRun.runId,
                [input.subagentId, ...input.stopAllForRun.siblings].sort(),
              ]
            : null,
        )
        .sort(),
    ).toEqual([
      ["earlier", ["a", "b"]],
      ["later", ["c"]],
    ]);
    for (const row of rows) expect(row.stopTarget?.input).not.toHaveProperty("stopAllForRun");
  });

  it("counts a helper once and stops it with its owner's run when a later run recorded it", () => {
    const driver = ProviderDriverKind.make("claudeAgent");
    const nested = (id: string, fields: Partial<OrchestrationV2Subagent> = {}) =>
      record(id, {
        driver,
        runId: RunId.make("later"),
        stopRunId: RunId.make("earlier"),
        nativeTaskRef: { driver, nativeId: id, strength: "strong" },
        ...fields,
      });
    const rows = rowsOf([
      nested("owner", { runId: RunId.make("earlier"), stopRunId: undefined }),
      nested("running"),
      nested("stopped", { status: "cancelled", completedAt: v2Now }),
      nested("done", { status: "completed", completedAt: v2Now }),
    ]);
    const tree = buildJobTree(root, family({}));
    expect(jobOutcomeCounts(tree.nodes, rows)).toEqual({ finished: 1, stopped: 1, failed: 0 });
    const { targets, unstoppable } = planJobStop(tree, rows);
    expect(unstoppable).toBe(0);
    expect(targets).toHaveLength(1);
    const input = targets[0]!.input;
    if (!("stopAllForRun" in input)) throw new Error("expected one stop for the whole run");
    expect(input.stopAllForRun.runId).toBe("earlier");
    expect([input.subagentId, ...input.stopAllForRun.siblings].sort()).toEqual([
      "owner",
      "running",
    ]);
  });

  it("stops a workflow's members through the workflow", () => {
    const member = (index: number) => ({
      index,
      label: `member-${index}`,
      model: "model",
      state: "running" as const,
      childThreadId: ThreadId.make(`member-${index}`),
    });
    const rows = rowsOf([
      record("wf", {
        driver: ProviderDriverKind.make("claudeAgent"),
        childThreadId: ThreadId.make("coordinator"),
        nativeTaskRef: {
          driver: ProviderDriverKind.make("claudeAgent"),
          nativeId: "task",
          strength: "strong",
        },
        workflow: {
          phases: [{ index: 0, title: "Review" }],
          agents: [{ ...member(1), phaseIndex: 0 }, member(2)],
        },
      }),
    ]);
    const native = (id: string) =>
      running(id, {
        creationSource: "provider",
        lineage: { ...v2ThreadShell.lineage, relationshipToParent: "subagent" },
      });
    const tree = buildJobTree(
      root,
      family({
        chat: [native("coordinator")],
        coordinator: [native("member-1"), native("member-2")],
      }),
    );
    const plan = planJobStop(tree, rows);
    expect(plan.targets.map((target) => target.kind)).toEqual(["workflow"]);
    expect(plan.unstoppable).toBe(0);
  });

  it("counts ended, stopped and failed agents once across rows and the tree", () => {
    const tree = buildJobTree(
      root,
      family({
        chat: [
          agent("b"),
          agent("cancelled", { status: "cancelled" }),
          agent("native"),
          agent("broken", { status: "failed" }),
        ],
      }),
    );
    const rows = rowsOf([
      record("task-b", {
        childThreadId: ThreadId.make("b"),
        status: "completed",
        completedAt: v2Now,
      }),
      record("task-cancelled", {
        childThreadId: ThreadId.make("cancelled"),
        status: "cancelled",
        completedAt: v2Now,
      }),
      record("task-native", {
        childThreadId: ThreadId.make("native"),
        status: "failed",
        completedAt: v2Now,
      }),
      record("task-linked", {
        origin: "app_owned",
        status: "completed",
        completedAt: v2Now,
        remoteChild: {
          environmentId: EnvironmentId.make("linked"),
          threadId: ThreadId.make("far"),
          label: "Linked computer",
        },
      }),
      record("task-active", { status: "running" }),
      record("task-running-linked", {
        origin: "app_owned",
        status: "running",
        remoteChild: {
          environmentId: EnvironmentId.make("linked"),
          threadId: ThreadId.make("far-running"),
          label: "Linked computer",
        },
      }),
    ]);
    expect(jobOutcomeCounts(tree.nodes, rows)).toEqual({
      finished: 2,
      stopped: 1,
      failed: 2,
    });
  });

  it("builds 50 agents in a chain", () => {
    const entries: Record<string, ReadonlyArray<EnvironmentThreadShell>> = {};
    for (let index = 0; index < 50; index += 1) {
      entries[index === 0 ? "chat" : `${index - 1}`] = [running(`${index}`)];
    }
    const tree = buildJobTree(root, family(entries));
    expect(tree.nodes.at(-1)!.depth).toBe(50);
    expect(jobTotals(tree).running).toBe(50);
  });

  it("includes the lead first and covers direct native helpers when stopping the whole job", () => {
    const native = running("direct", {
      creationSource: "provider",
      lineage: {
        parentThreadId: root.threadId,
        relationshipToParent: "subagent",
        rootThreadId: root.threadId,
      },
    });
    const tree = buildJobTree(root, family({ chat: [running("app"), native] }));
    const plan = planJobStop(tree, [], { includeRoot: true });
    expect(plan.targets.map((target) => target.input.threadId)).toEqual(["chat"]);
    expect(plan.unstoppable).toBe(0);
    const leadRow = buildJobLeadRow(running("chat").source);
    expect(leadRow).toMatchObject({ kind: "lead", depth: 0, active: true, status: "running" });
  });
});

describe("resolveJobLeadThreadId", () => {
  const leadId = ThreadId.make("lead");
  const helperId = ThreadId.make("helper");
  const nestedId = ThreadId.make("nested");
  const shell = (
    id: ThreadId,
    parentThreadId: ThreadId | null,
    over: Partial<OrchestrationV2ThreadShell["lineage"]> = {},
  ) =>
    agent(id, {
      lineage: {
        rootThreadId: leadId,
        parentThreadId,
        relationshipToParent: parentThreadId === null ? null : "subagent",
        ...over,
      },
    }).source;
  const index = (...threads: ReadonlyArray<OrchestrationV2ThreadShell>) =>
    new Map(threads.map((thread) => [thread.id, thread]));

  it("reads the server's lead even through a missing or cross-computer parent", () => {
    const remote = EnvironmentId.make("other");
    const ref = { environmentId, threadId: nestedId };
    expect(
      resolveJobLeadRef(ref, () => undefined, {
        threadId: leadId,
        environmentId: remote,
        depth: 2,
      }),
    ).toEqual({ environmentId: remote, threadId: leadId });
    const parent = { environmentId: remote, threadId: helperId };
    expect(
      resolveJobLeadRef(ref, (target) =>
        target.environmentId === environmentId
          ? {
              ...shell(nestedId, null),
              delegatedFrom: { ...parent, title: "Parent" },
            }
          : shell(helperId, leadId),
      ),
    ).toEqual({ environmentId: remote, threadId: leadId });
  });

  it("finds the lead from any agent of the job", () => {
    const job = index(shell(leadId, null), shell(helperId, leadId), shell(nestedId, helperId));
    for (const id of [leadId, helperId, nestedId]) {
      expect(resolveJobLeadThreadId(id, job)).toBe(leadId);
    }
  });

  it("stops at side chats, forks, and missing ancestors", () => {
    const side = shell(helperId, leadId, { sideChat: true });
    const fork = shell(helperId, leadId, { relationshipToParent: "fork" });
    for (const parent of [side, fork]) {
      expect(
        resolveJobLeadThreadId(
          nestedId,
          index(shell(leadId, null), parent, shell(nestedId, helperId)),
        ),
      ).toBe(helperId);
    }
    expect(resolveJobLeadThreadId(nestedId, index(shell(nestedId, helperId)))).toBe(helperId);
  });

  it("chooses the same lead on every entry into a cycle", () => {
    const cycle = index(shell(leadId, helperId), shell(helperId, leadId), shell(nestedId, leadId));
    for (const id of [leadId, helperId, nestedId]) {
      expect(resolveJobLeadThreadId(id, cycle)).toBe(helperId);
    }
  });
});

describe("resolveJobAgentFacts", () => {
  const work = ProviderInstanceId.make("codex_work");
  const providers = [
    {
      instanceId: work,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Work account",
      models: [],
    },
  ] as unknown as ReadonlyArray<ServerProvider>;
  const facts = (...input: Parameters<typeof resolveJobAgentFacts>) => {
    const { accountLabel, modelLabel } = resolveJobAgentFacts(...input);
    return { accountLabel, modelLabel };
  };

  it("names the account and the model that ran", () => {
    expect(
      facts(
        {
          subagent: record("task", { providerInstanceId: work, model: "gpt-5.4" }),
          thread: null,
        },
        providers,
      ),
    ).toEqual({
      accountLabel: "Work account",
      modelLabel: "GPT-5.4",
    });
  });

  it("leaves an unknown account, and a model a provider's own agent did not report, unknown", () => {
    const native = agent("native", { creationSource: "provider" }).source;
    expect(facts({ subagent: null, thread: native }, providers)).toEqual({
      accountLabel: null,
      modelLabel: null,
    });
  });
});

describe("agent context tokens", () => {
  it("reads an ended agent's last report and encodes selector keys without losing null", () => {
    const live = running("live", { activityTokensUsed: 43_000 });
    expect(jobAgentTokenSource(live.source)).toEqual({ kind: "known", tokens: 43_000 });
    expect(encodeJobAgentTokenState(live)).toBe("k:43000");
    expect(decodeJobAgentTokenState("k:43000", null)).toEqual({ kind: "known", tokens: 43_000 });
    expect(encodeJobAgentTokenState(running("empty", { activityTokensUsed: null }))).toBe("k:");
    expect(decodeJobAgentTokenState("k:", null)).toEqual({ kind: "known", tokens: null });

    const ended = agent("ended", { updatedAt: v2Now });
    expect(jobAgentTokenSource(ended.source)).toEqual({
      kind: "read",
      input: { threadId: ThreadId.make("ended"), revision: DateTime.formatIso(v2Now) },
    });
    const encoded = encodeJobAgentTokenState(ended);
    expect(decodeJobAgentTokenState(encoded, null)).toEqual({
      kind: "read",
      input: { threadId: ThreadId.make("ended"), revision: DateTime.formatIso(v2Now) },
    });

    const active = ProviderThreadId.make("provider-active");
    const turn = (providerThreadId: ProviderThreadId, usedTokens: number, updatedAt: string) =>
      ({ providerThreadId, tokenUsage: { usedTokens, updatedAt } }) as never;
    const turns = [
      turn(active, 10, "2026-06-20T00:00:00.000Z"),
      turn(active, 20, "2026-06-20T00:01:00.000Z"),
      turn(ProviderThreadId.make("provider-left"), 99, "2026-06-20T00:02:00.000Z"),
    ];
    expect(
      lastReportedContextTokens({
        thread: { activeProviderThreadId: active },
        providerTurns: turns,
      }),
    ).toBe(20);
    expect(
      lastReportedContextTokens({ thread: { activeProviderThreadId: active }, providerTurns: [] }),
    ).toBeNull();
  });
});

describe("canStopWholeJob", () => {
  const nowMs = Date.parse("2026-12-27T12:00:00.000Z");
  const resetAt = "2026-12-27T13:00:00.000Z";
  const runId = RunId.make("run:limited");
  const handoverSettings = new Map([
    [
      environmentId,
      {
        usageLimitRecoveryMode: "handover" as const,
        usageLimitHandoverAccounts: [ProviderInstanceId.make("spare")],
      },
    ],
  ]);

  it("allows stopping when lead or helper resumes after a usage limit, even when idle", () => {
    const idleLead = agent("chat");
    const armedHelper = agent("helper", {
      status: "failed",
      lastErrorClass: "usage_limit",
      usageLimitResetAt: resetAt,
      latestRunId: runId,
      limitRecovery: { runId, resetAt, autoResume: true },
    });
    const tree = buildJobTree(root, family({ chat: [armedHelper] }));
    expect(
      canStopWholeJob({
        leadUnreachable: false,
        leadShell: idleLead,
        job: tree,
        runningCount: 0,
        settingsByEnvironment: new Map(),
        nowMs,
      }),
    ).toBe(true);

    const limitedLead = agent("chat", {
      status: "failed",
      lastErrorClass: "usage_limit",
      usageLimitResetAt: resetAt,
      latestRunId: runId,
    });
    const emptyTree = buildJobTree(root, family({}));
    expect(
      canStopWholeJob({
        leadUnreachable: false,
        leadShell: limitedLead,
        job: emptyTree,
        runningCount: 0,
        settingsByEnvironment: handoverSettings,
        nowMs,
      }),
    ).toBe(true);
    expect(
      canStopWholeJob({
        leadUnreachable: false,
        leadShell: limitedLead,
        job: emptyTree,
        runningCount: 0,
        settingsByEnvironment: handoverSettings,
        nowMs: Date.parse(resetAt) + 1,
      }),
    ).toBe(false);
    expect(
      canStopWholeJob({
        leadUnreachable: true,
        leadShell: running("chat"),
        job: tree,
        runningCount: 1,
        settingsByEnvironment: handoverSettings,
        nowMs,
      }),
    ).toBe(false);
  });
});
