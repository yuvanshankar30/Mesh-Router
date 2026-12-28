/** The agents of a chat's whole job: its helpers, their helpers, and so on. No React. */
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { NodeId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  canStopNativeSubagentsForRun,
  isProviderNativeSubagentThread,
  subagentStopRunId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";

import { scopedThreadKey } from "../environment/scoped.ts";
import { type EnvironmentThreadShell, shellRuntime, threadRuntimeIsActive } from "./models.ts";
import {
  type OverviewSubagentStopTarget,
  type ThreadSubagentOverviewRow,
  workflowMembers,
} from "./threadSubagents.ts";

export type JobAgentState = "running" | "waiting" | "failed" | "done";

export interface JobNode {
  readonly thread: EnvironmentThreadShell;
  /** 1 for the chat's own helpers. */
  readonly depth: number;
  readonly state: JobAgentState;
  /** False when its line ends at a thread that is not listed, so it may be another chat's. */
  readonly ours: boolean;
  readonly providerInstanceId: EnvironmentThreadShell["modelSelection"]["instanceId"];
  readonly model: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  /** Null when the server reports none, as for finished agents. */
  readonly tokens: number | null;
}

export interface JobTree {
  readonly root: ScopedThreadRef;
  /** Each agent once, every parent before its own helpers. */
  readonly nodes: ReadonlyArray<JobNode>;
}

export interface JobTotals {
  /** Agents still at work, those waiting on the user or on their own background work included. */
  readonly running: number;
  readonly total: number;
  readonly tokens: number | null;
}

export const isJobNodeWorking = (node: JobNode) =>
  node.state === "running" || node.state === "waiting";

/** Whether an agent of the tree works, by its thread or by the chat's own record of it. */
function workingIn(rows: ReadonlyArray<ThreadSubagentOverviewRow>): (node: JobNode) => boolean {
  const active = new Set(rows.flatMap((row) => (row.active ? [rowThreadId(row)] : [])));
  return (node) => isJobNodeWorking(node) || active.has(node.thread.id);
}

const iso = (value: DateTime.Utc | null | undefined) => (value ? DateTime.formatIso(value) : null);

function jobNode(thread: EnvironmentThreadShell, depth: number, ours: boolean): JobNode {
  const { source } = thread;
  // An agent whose turn ended still works while it waits on its own background work.
  const active =
    threadRuntimeIsActive(shellRuntime(source)) ||
    (source.status !== "failed" &&
      backgroundWorkHoldsCompletion(source.pendingBackgroundTasks ?? []));
  return {
    thread,
    depth,
    ours,
    state: active
      ? thread.hasPendingApprovals || thread.hasPendingUserInput
        ? "waiting"
        : "running"
      : source.status === "failed"
        ? "failed"
        : "done",
    providerInstanceId: thread.modelSelection.instanceId,
    model: thread.modelSelection.model,
    startedAt: iso((active ? source.activityRunStartedAt : null) ?? source.latestRunStartedAt),
    completedAt: active ? null : iso(source.latestRunCompletedAt),
    tokens: source.activityTokensUsed ?? null,
  };
}

/**
 * The tree under a chat, from `jobChildrenAtom`. An agent whose parent is not listed still shows
 * under its family's root chat, unless `threads` (the chat's computer, by id) shows that it
 * descends from a fork or a side chat. A loop is cut where it closes.
 */
export function buildJobTree(
  root: ScopedThreadRef,
  childrenByParent: ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>>,
  threads: ReadonlyMap<ThreadId, Pick<OrchestrationV2ThreadShell, "lineage">> = new Map(),
): JobTree {
  const rootKey = scopedThreadKey(root);
  const keyOf = (thread: EnvironmentThreadShell) =>
    scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });
  const seen = new Set([rootKey]);
  const nodes: JobNode[] = [];
  const visit = (thread: EnvironmentThreadShell, depth: number, ours: boolean) => {
    const key = keyOf(thread);
    if (seen.has(key) || thread.source.lineage.sideChat === true) return;
    seen.add(key);
    nodes.push(jobNode(thread, depth, ours));
    for (const child of childrenByParent.get(key) ?? []) visit(child, depth + 1, ours);
  };
  for (const child of childrenByParent.get(rootKey) ?? []) visit(child, 1, true);

  // A fork and a side chat share their source's family root, but their agents are their own.
  // Undefined when the line ends at a thread that is not listed: an archived fork, or a helper.
  const isOurs = (thread: EnvironmentThreadShell): boolean | undefined => {
    const walked = new Set<ThreadId>();
    let id = thread.source.lineage.parentThreadId;
    while (id !== null && !walked.has(id)) {
      if (id === root.threadId) return true;
      walked.add(id);
      const lineage = threads.get(id)?.lineage;
      if (lineage === undefined) return undefined;
      if (lineage.relationshipToParent !== "subagent" || lineage.sideChat === true) return false;
      id = lineage.parentThreadId;
    }
    return undefined;
  };

  const loaded = new Set<string>();
  for (const children of childrenByParent.values()) {
    for (const child of children) loaded.add(keyOf(child));
  }
  for (const [parentKey, children] of childrenByParent) {
    if (parentKey === rootKey || loaded.has(parentKey)) continue;
    for (const child of children) {
      if (
        child.environmentId === root.environmentId &&
        child.source.lineage.rootThreadId === root.threadId
      ) {
        const ours = isOurs(child);
        if (ours !== false) visit(child, 1, ours === true);
      }
    }
  }
  return { root, nodes };
}

export function jobNodeElapsedMs(node: JobNode, nowMs: number): number | null {
  return deriveSubagentElapsedMs(
    {
      status: isJobNodeWorking(node) ? "running" : "completed",
      startedAt: node.startedAt,
      completedAt: node.completedAt,
    },
    nowMs,
  );
}

/** The thread an agents-list row stands for, here or on a linked computer. */
export const rowThreadId = (row: ThreadSubagentOverviewRow) =>
  row.childThreadId ?? row.subagent?.remoteChild?.threadId ?? null;

/**
 * Tokens of an agents-list row, or null when nothing reports them. A provider's own agent has no
 * turns of its own, so its count is in the chat's record of it.
 */
export const rowTokens = (row: ThreadSubagentOverviewRow): number | null =>
  row.workflowGroup?.workflow.usage?.totalTokens ??
  row.subagent?.totalTokens ??
  row.childShell?.activityTokensUsed ??
  null;

/** Threads the chat's records mark failed, even when their own shell has no outcome. */
export function failedAgentThreads(
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
): ReadonlySet<string> {
  const failed = new Set<string>();
  for (const row of rows) {
    if (row.status === "failed" && row.childThreadId !== null) failed.add(row.childThreadId);
    if (row.workflowGroup === null) continue;
    for (const member of workflowMembers(row.workflowGroup)) {
      if (member.status === "failed" && member.childThreadId !== null) {
        failed.add(member.childThreadId);
      }
    }
  }
  return failed;
}

/** Totals of the tree, plus agents only the parent's own records know: those with no thread. */
export function jobTotals(
  job: JobTree,
  rows: ReadonlyArray<ThreadSubagentOverviewRow> = [],
): JobTotals {
  const inTree = new Set(job.nodes.map((node) => node.thread.id));
  const working = workingIn(rows);
  const recordedTokens = new Map(rows.map((row) => [rowThreadId(row), rowTokens(row)]));
  let running = 0;
  let total = job.nodes.length;
  let tokens: number | null = null;
  const addTokens = (count: number | null | undefined) => {
    if (count != null) tokens = (tokens ?? 0) + count;
  };
  for (const node of job.nodes) {
    if (working(node)) running += 1;
    addTokens(node.tokens ?? recordedTokens.get(node.thread.id));
  }
  for (const row of rows) {
    const threadId = rowThreadId(row);
    if (threadId !== null && (inTree.has(threadId) || row.childThreadId !== null)) continue;
    total += 1;
    if (row.active) running += 1;
    addTokens(rowTokens(row));
  }
  return { running, total, tokens };
}

export interface JobOutcomeCounts {
  readonly finished: number;
  readonly stopped: number;
  readonly failed: number;
}

/**
 * How many agents of a job ended, were stopped, or failed, each counted once. Agents in the rows
 * win over the tree; agents only the chat's records know are counted from the rows.
 */
export function jobOutcomeCounts(
  nodes: ReadonlyArray<{
    readonly thread: { readonly id: ThreadId; readonly source: { readonly status: string } };
    readonly state: string;
  }>,
  rows: ReadonlyArray<ThreadSubagentOverviewRow> = [],
): JobOutcomeCounts {
  const listed = new Set<string>();
  let finished = 0;
  let stopped = 0;
  let failed = 0;
  for (const row of rows) {
    const threadId = rowThreadId(row);
    if (threadId !== null) listed.add(threadId);
    for (const id of [row.subagent?.id, row.subagent?.nativeTaskRef?.nativeId]) {
      if (id) listed.add(id);
    }
    if (row.active) continue;
    if (row.status === "failed") failed += 1;
    else if (row.status === "cancelled" || row.status === "interrupted") stopped += 1;
    else if (row.completedAt !== null || row.status === "completed") finished += 1;
  }
  const failedThreads = failedAgentThreads(rows);
  for (const node of nodes) {
    if (listed.has(node.thread.id)) continue;
    listed.add(node.thread.id);
    if (node.state === "failed" || failedThreads.has(node.thread.id)) failed += 1;
    else if (node.state === "done") {
      const { status } = node.thread.source;
      if (status === "cancelled" || status === "interrupted") stopped += 1;
      else finished += 1;
    }
  }
  return { finished, stopped, failed };
}

export type JobStopTarget = (
  | OverviewSubagentStopTarget
  | {
      readonly kind: "subagent";
      readonly input: {
        readonly threadId: ThreadId;
        readonly subagentId: NodeId;
        readonly stopAllForRun: { readonly runId: RunId; readonly siblings: ReadonlyArray<NodeId> };
      };
    }
) & {
  readonly environmentId: ScopedThreadRef["environmentId"];
};

/**
 * What "Stop all" sends, parents first: each list row's own stop, then a thread stop for every
 * other running agent. The chat itself is left alone. `unstoppable` counts running agents
 * that nothing here can stop: a provider's own under no stopped thread, one that may be another
 * chat's, and a row with no stop and no thread in the tree.
 */
export function planJobStop(
  job: JobTree,
  rows: ReadonlyArray<ThreadSubagentOverviewRow> = [],
): { readonly targets: ReadonlyArray<JobStopTarget>; readonly unstoppable: number } {
  const targets: JobStopTarget[] = [];
  const grouped = new Map<RunId, NodeId[]>();
  const covered = new Set<string>();
  const inTree = new Set<string>(job.nodes.map((node) => node.thread.id));
  const working = workingIn(rows);
  let unstoppable = 0;
  for (const row of rows) {
    const threadId = rowThreadId(row);
    if (row.stopTarget === null) {
      if (row.active && (threadId === null || !inTree.has(threadId))) unstoppable += 1;
      continue;
    }
    if (threadId !== null) covered.add(threadId);
    const agent = row.rawSubagent;
    const runId = agent === null || agent === undefined ? null : subagentStopRunId(agent);
    if (
      row.stopTarget.kind === "subagent" &&
      agent != null &&
      runId !== null &&
      canStopNativeSubagentsForRun(agent)
    ) {
      const siblings = grouped.get(runId);
      if (siblings !== undefined) {
        siblings.push(agent.id);
        continue;
      }
      const group = { runId, siblings: new Array<NodeId>() };
      grouped.set(runId, group.siblings);
      targets.push({
        kind: "subagent",
        environmentId: job.root.environmentId,
        input: { ...row.stopTarget.input, stopAllForRun: group },
      });
      continue;
    }
    targets.push({ ...row.stopTarget, environmentId: job.root.environmentId });
    // Stopping a workflow stops its members.
    if (row.stopTarget.kind === "workflow" && row.workflowGroup !== null) {
      for (const member of workflowMembers(row.workflowGroup)) {
        if (member.childThreadId !== null) covered.add(member.childThreadId);
      }
    }
  }
  // Stopping a thread ends the provider's own agents under it, and theirs.
  const ended = new Set<string | null>();
  for (const node of job.nodes) {
    const { thread } = node;
    if (!working(node)) continue;
    const native = isProviderNativeSubagentThread(thread.source);
    const ends = native ? ended.has(thread.source.lineage.parentThreadId) : node.ours;
    if (ends) ended.add(thread.id);
    if (covered.has(thread.id) || (native && ends)) continue;
    if (native || !node.ours) {
      unstoppable += 1;
      continue;
    }
    targets.push({
      kind: "thread",
      environmentId: thread.environmentId,
      input: { threadId: thread.id },
    });
  }
  return { targets, unstoppable };
}
