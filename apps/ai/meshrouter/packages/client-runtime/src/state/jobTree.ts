/** The agents of a chat's whole job: its helpers, their helpers, and so on. No React. */
import type { ScopedThreadRef } from "@meshrouter/contracts/environment";
import type { NodeId, RunId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import {
  canStopNativeSubagentsForRun,
  helperLink,
  isOrchestrationV2WorkActive,
  isProviderNativeSubagentThread,
  subagentStopRunId,
  type OrchestrationV2HelperJob,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItemStatus,
} from "@meshrouter/contracts/orchestrationV2";
import type { ServerProvider } from "@meshrouter/contracts/server";
import type { ServerSettings } from "@meshrouter/contracts/settings";
import { deriveSubagentElapsedMs } from "@meshrouter/shared/orchestrationTiming";
import { backgroundWorkHoldsCompletion } from "@meshrouter/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import { mSource, type M } from "gt-i18n";

import { scopedThreadKey } from "../environment/scoped.ts";
import { latestProviderTurnTokenUsage } from "./contextWindow.ts";
import { type EnvironmentThreadShell, shellRuntime, threadRuntimeIsActive } from "./models.ts";
import { resolveProviderInstanceDisplayName } from "./providerInstanceDisplay.ts";
import { resolveSubagentMetadata } from "./subagentDisplay.ts";
import {
  normalizeSubagentStatus,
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

/**
 * Whether a chat that ended at a usage limit can start again without anyone asking: its resume is
 * armed, or its computer may move it to another account until the limit resets. Stop ends both.
 */
export function resumesAfterLimit(
  shell: Pick<
    OrchestrationV2ThreadShell,
    | "status"
    | "lastErrorClass"
    | "latestRunId"
    | "latestRunStopRequested"
    | "limitRecovery"
    | "usageLimitResetAt"
    | "archivedAt"
    | "settledOverride"
  >,
  settings:
    | Pick<ServerSettings, "usageLimitRecoveryMode" | "usageLimitHandoverAccounts">
    | undefined,
  nowMs: number,
): boolean {
  if (
    shell.status !== "failed" ||
    shell.lastErrorClass !== "usage_limit" ||
    shell.latestRunStopRequested === true ||
    shell.archivedAt !== null ||
    shell.settledOverride === "settled"
  )
    return false;
  if (shell.limitRecovery?.runId === shell.latestRunId && shell.limitRecovery?.autoResume === true)
    return true;
  return (
    settings?.usageLimitRecoveryMode === "handover" &&
    settings.usageLimitHandoverAccounts.length > 0 &&
    (shell.usageLimitResetAt == null || Date.parse(shell.usageLimitResetAt) > nowMs)
  );
}

/** Whether "Stop whole job" should be offered: active lead/helpers, or any agent that resumes after a usage limit. */
export function canStopWholeJob(input: {
  readonly leadUnreachable: boolean;
  readonly leadShell: EnvironmentThreadShell | null;
  readonly job: JobTree;
  readonly runningCount: number;
  readonly settingsByEnvironment: ReadonlyMap<
    ScopedThreadRef["environmentId"],
    Pick<ServerSettings, "usageLimitRecoveryMode" | "usageLimitHandoverAccounts"> | undefined
  >;
  readonly nowMs: number;
}): boolean {
  if (input.leadUnreachable || input.leadShell === null) return false;
  if (jobLeadOverviewRow(input.leadShell).active || input.runningCount > 0) return true;
  if (input.job.nodes.some(isJobNodeWorking)) return true;
  if (
    resumesAfterLimit(
      input.leadShell.source,
      input.settingsByEnvironment.get(input.leadShell.environmentId),
      input.nowMs,
    )
  ) {
    return true;
  }
  return input.job.nodes.some(({ thread }) =>
    resumesAfterLimit(
      thread.source,
      input.settingsByEnvironment.get(thread.environmentId),
      input.nowMs,
    ),
  );
}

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
  membership?: {
    readonly depths: ReadonlyMap<ThreadId, number>;
    readonly family: ReadonlySet<ThreadId>;
  },
): JobTree {
  const rootKey = scopedThreadKey(root);
  const keyOf = (thread: EnvironmentThreadShell) =>
    scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });
  const seen = new Set([rootKey]);
  const nodes: JobNode[] = [];
  const visit = (thread: EnvironmentThreadShell, depth: number, ours: boolean) => {
    const key = keyOf(thread);
    if (seen.has(key) || thread.source.lineage.sideChat === true) return;
    if (
      thread.environmentId === root.environmentId &&
      membership?.family.has(thread.id) &&
      !membership.depths.has(thread.id)
    )
      return;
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
        const depth = membership?.depths.get(child.id);
        const ours = depth !== undefined ? true : isOurs(child);
        if (ours !== false) visit(child, depth ?? 1, ours === true);
      }
    }
  }
  // A deleted intermediate thread may still have a persisted job link on the server.
  // Its living helpers keep their authoritative depth, even when the parent shell is absent.
  if (membership !== undefined) {
    for (const children of childrenByParent.values()) {
      for (const child of children) {
        if (child.environmentId !== root.environmentId) continue;
        const depth = membership.depths.get(child.id);
        if (depth !== undefined && depth > 0) visit(child, depth, true);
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

/** The computer that owns each row's control command, distinct from a delegated child's computer. */
export type ScopedJobOverviewRow = ThreadSubagentOverviewRow & {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly lead?: boolean;
};

export function jobNodeOverviewRow(node: JobNode): ScopedJobOverviewRow {
  const { thread, depth } = node;
  const shell = thread.source;
  const active = isJobNodeWorking(node);
  return {
    key: `job:${scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id })}`,
    environmentId: thread.environmentId,
    depth: Math.max(0, depth - 1),
    parentThreadId: shell.lineage.parentThreadId ?? shell.delegatedFrom?.threadId ?? shell.id,
    childThreadId: shell.id,
    subagent: null,
    rawSubagent: null,
    childShell: shell,
    workflowGroup: null,
    stopTarget:
      active && node.ours && !isProviderNativeSubagentThread(shell)
        ? { kind: "thread", input: { threadId: shell.id } }
        : null,
    status: node.state === "done" ? "completed" : node.state,
    active,
    subtreeActive: active,
    childCount: 0,
    startedAt: (active ? shell.activityRunStartedAt : null) ?? shell.latestRunStartedAt ?? null,
    completedAt: active ? null : (shell.latestRunCompletedAt ?? null),
    updatedAt: shell.updatedAt,
    sortTimeMs: 0,
  };
}

export function jobLeadOverviewRow(thread: EnvironmentThreadShell): ScopedJobOverviewRow {
  const row = jobNodeOverviewRow(jobNode(thread, 0, true));
  return {
    ...row,
    lead: true,
    stopTarget: row.active
      ? { kind: "thread", input: { threadId: thread.id, stopDelegatedTasks: false } }
      : null,
  };
}

export function jobOverviewRowRef(row: ScopedJobOverviewRow): ScopedThreadRef | null {
  if (row.subagent?.remoteChild !== undefined) return row.subagent.remoteChild;
  return row.childThreadId === null
    ? null
    : { environmentId: row.environmentId, threadId: row.childThreadId };
}

/** Keep projection-only agents and workflows, adding shell-only descendants at their actual depth. */
export function mergeJobOverviewRows(
  tree: JobTree,
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
  workflowRows: ReadonlyArray<ThreadSubagentOverviewRow> = [],
): ReadonlyArray<ScopedJobOverviewRow> {
  const scoped = rows.map((row) => ({ ...row, environmentId: tree.root.environmentId }));
  const represented = new Set<string>();
  const remember = (row: ScopedJobOverviewRow) => {
    const ref = jobOverviewRowRef(row);
    if (ref !== null) represented.add(scopedThreadKey(ref));
    if (row.workflowGroup !== null) {
      for (const member of workflowMembers(row.workflowGroup)) {
        if (member.childThreadId !== null)
          represented.add(
            scopedThreadKey({
              environmentId: row.environmentId,
              threadId: member.childThreadId as ThreadId,
            }),
          );
      }
    }
  };
  for (const row of [
    ...scoped,
    ...workflowRows.map((row) => ({ ...row, environmentId: tree.root.environmentId })),
  ])
    remember(row);
  const merged: ScopedJobOverviewRow[] = [...scoped];
  for (const node of tree.nodes) {
    const ref = { environmentId: node.thread.environmentId, threadId: node.thread.id };
    if (represented.has(scopedThreadKey(ref))) continue;
    const row = jobNodeOverviewRow(node);
    const parent = jobParentRef(ref.environmentId, node.thread.source) ?? {
      environmentId: ref.environmentId,
      threadId: row.parentThreadId,
    };
    const parentIndex = merged.findIndex((candidate) => {
      const target = jobOverviewRowRef(candidate);
      return target !== null && scopedThreadKey(target) === scopedThreadKey(parent);
    });
    let index = parentIndex === -1 ? merged.length : parentIndex + 1;
    while (
      index < merged.length &&
      parentIndex !== -1 &&
      merged[index]!.depth > merged[parentIndex]!.depth
    )
      index++;
    merged.splice(index, 0, row);
    remember(row);
  }
  return merged;
}

/** A provider's own agent reports cumulative use, while thread shells report context. */
export function rowTokenReport(row: ThreadSubagentOverviewRow): {
  readonly kind: "context" | "total";
  readonly tokens: number | null;
} {
  const total = row.workflowGroup?.workflow.usage?.totalTokens ?? row.subagent?.totalTokens ?? null;
  // A provider's own agent may have a thread, which reports no context of its own.
  return rowThreadId(row) === null ||
    row.workflowGroup !== null ||
    (row.subagent?.origin === "provider_native" && total !== null)
    ? { kind: "total", tokens: total }
    : { kind: "context", tokens: row.childShell?.activityTokensUsed ?? null };
}

/** The thread an agents-list row stands for, here or on a linked computer. */
export const rowThreadId = (row: ThreadSubagentOverviewRow) =>
  row.childThreadId ?? row.subagent?.remoteChild?.threadId ?? null;

const jobRowKey = (
  environmentId: ScopedThreadRef["environmentId"],
  row: ThreadSubagentOverviewRow,
) => {
  const ref = jobOverviewRowRef({ ...row, environmentId });
  return ref === null ? null : scopedThreadKey(ref);
};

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

/** Whether a thread does part of another thread's job. A side chat is a conversation of its own. */
export const isJobHelperLineage = (lineage: OrchestrationV2ThreadShell["lineage"]): boolean =>
  lineage.relationshipToParent === "subagent" &&
  lineage.sideChat !== true &&
  lineage.parentThreadId !== null;

/**
 * The thread that leads the job `threadId` works in: its topmost ancestor through subagent
 * launches, or the thread itself. `lineage.rootThreadId` is no substitute, since a fork keeps the
 * root of the thread it left. An ancestor missing from `shells` is an unavailable lead until the server resolves the job.
 */
export function resolveJobLeadThreadId(
  threadId: ThreadId,
  shells: ReadonlyMap<ThreadId, Pick<OrchestrationV2ThreadShell, "lineage">>,
): ThreadId {
  const seen = new Set<ThreadId>([threadId]);
  let leadId = threadId;
  for (;;) {
    const lineage = shells.get(leadId)?.lineage;
    const parentId =
      lineage !== undefined && isJobHelperLineage(lineage) ? lineage.parentThreadId : null;
    if (parentId === null) return leadId;
    if (seen.has(parentId)) {
      const cycle = [...seen].slice([...seen].indexOf(parentId));
      return cycle.sort()[0]!;
    }
    seen.add(parentId);
    leadId = parentId;
  }
}

/** The server's job identity is authoritative, including when a helper is on another computer. */
export function resolveJobLeadRef(
  ref: ScopedThreadRef,
  readShell: (
    ref: ScopedThreadRef,
  ) =>
    | Pick<
        OrchestrationV2ThreadShell,
        "lineage" | "createdBy" | "delegatedFrom" | "launchedFrom" | "helperJob"
      >
    | undefined,
  serverJob?: OrchestrationV2HelperJob,
): ScopedThreadRef {
  if (serverJob !== undefined) {
    return {
      environmentId: serverJob.environmentId ?? ref.environmentId,
      threadId: serverJob.threadId,
    };
  }
  const visited = new Map<string, ScopedThreadRef>();
  let current = ref;
  for (;;) {
    const key = scopedThreadKey(current);
    if (visited.has(key)) {
      const cycle = [...visited.keys()].slice([...visited.keys()].indexOf(key));
      return visited.get(cycle.sort()[0]!)!;
    }
    visited.set(key, current);
    const shell = readShell(current);
    if (shell === undefined) return current;
    const link = helperLink(shell);
    if (link.startedBy !== null) {
      current = { environmentId: current.environmentId, threadId: link.startedBy };
    } else if (link.elsewhere !== null) {
      current = {
        environmentId: link.elsewhere.environmentId ?? current.environmentId,
        threadId: link.elsewhere.threadId,
      };
    } else if (shell.delegatedFrom != null) {
      current = {
        environmentId: shell.delegatedFrom.environmentId,
        threadId: shell.delegatedFrom.threadId,
      };
    } else return current;
  }
}

export function jobParentRef(
  environmentId: ScopedThreadRef["environmentId"],
  shell: OrchestrationV2ThreadShell,
): ScopedThreadRef | undefined {
  if (shell.lineage.sideChat === true) return undefined;
  const link = helperLink(shell);
  if (link.startedBy !== null) return { environmentId, threadId: link.startedBy };
  const caller = shell.delegatedFrom ?? shell.launchedFrom;
  if (caller !== undefined && caller !== null)
    return { environmentId: caller.environmentId ?? environmentId, threadId: caller.threadId };
  return link.elsewhere === null
    ? undefined
    : {
        environmentId: link.elsewhere.environmentId ?? environmentId,
        threadId: link.elsewhere.threadId,
      };
}

export interface JobLeadRow {
  readonly kind: "lead";
  readonly key: string;
  readonly depth: 0;
  readonly thread: OrchestrationV2ThreadShell;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly active: boolean;
  readonly startedAt: DateTime.Utc | null;
  readonly completedAt: DateTime.Utc | null;
}

export function buildJobLeadRow(thread: OrchestrationV2ThreadShell): JobLeadRow {
  const status = normalizeSubagentStatus(thread.activityRunStatus ?? thread.status);
  const active = isOrchestrationV2WorkActive(status);
  return {
    kind: "lead",
    key: `lead:${thread.id}`,
    depth: 0,
    thread,
    status,
    active,
    startedAt: (active ? thread.activityRunStartedAt : thread.latestRunStartedAt) ?? null,
    completedAt: active ? null : (thread.latestRunCompletedAt ?? null),
  };
}

export interface JobAgentFacts {
  readonly provider: ServerProvider | undefined;
  readonly providerInstanceId: ServerProvider["instanceId"] | undefined;
  readonly modelSelection: OrchestrationV2Subagent["modelSelection"];
  /** The account's name, or null when nothing here knows it. */
  readonly accountLabel: string | null;
  /** The model that ran, or null when it was not reported. */
  readonly modelLabel: string | null;
}

/**
 * The account and model an agent ran with. A provider's own subagent copies its parent's model
 * onto its thread when the provider reports none, so that thread's model is never shown as fact.
 */
export function resolveJobAgentFacts(
  agent: {
    readonly subagent: Pick<
      OrchestrationV2Subagent,
      "model" | "executedModel" | "modelSelection" | "providerInstanceId"
    > | null;
    readonly thread: Pick<
      OrchestrationV2ThreadShell,
      "creationSource" | "modelSelection" | "providerInstanceId"
    > | null;
  },
  providers: ReadonlyArray<ServerProvider> | undefined,
  resolve: M = mSource,
): JobAgentFacts {
  const { subagent, thread } = agent;
  const reportedModel = subagent?.executedModel?.trim() || subagent?.model?.trim() || null;
  const modelSelection =
    subagent?.modelSelection ??
    (reportedModel !== null || thread?.creationSource === "provider"
      ? undefined
      : thread?.modelSelection);
  const providerInstanceId =
    modelSelection?.instanceId ?? subagent?.providerInstanceId ?? thread?.providerInstanceId;
  const provider = providers?.find((entry) => entry.instanceId === providerInstanceId);
  const metadata = resolveSubagentMetadata(
    { model: reportedModel, modelSelection, provider },
    resolve,
  );
  return {
    provider,
    providerInstanceId,
    modelSelection,
    accountLabel: provider === undefined ? null : resolveProviderInstanceDisplayName(provider),
    modelLabel: metadata.modelSlug === null ? null : metadata.modelLabel,
  };
}

/**
 * Tokens in an agent's context at its last report, as its shell row counts them. This is not the
 * total the agent processed, so the counts of several agents do not add up to a job's cost.
 */
export function lastReportedContextTokens(projection: {
  readonly thread: Pick<OrchestrationV2ThreadProjection["thread"], "activeProviderThreadId">;
  readonly providerTurns: OrchestrationV2ThreadProjection["providerTurns"];
}): number | null {
  const { activeProviderThreadId } = projection.thread;
  return (
    latestProviderTurnTokenUsage(
      projection.providerTurns,
      null,
      activeProviderThreadId === null ? null : { id: activeProviderThreadId },
    )?.usedTokens ?? null
  );
}

export type JobAgentTokenSource =
  | { readonly kind: "known"; readonly tokens: number | null }
  /** Input for the `threadContextTokens` query. */
  | { readonly kind: "read"; readonly input: { threadId: ThreadId; revision: string } };

/** A thread's row counts tokens only while it works; afterwards its last turn has to be read. */
export function jobAgentTokenSource(
  thread: Pick<
    OrchestrationV2ThreadShell,
    "id" | "activityRunStatus" | "activityTokensUsed" | "updatedAt"
  > | null,
): JobAgentTokenSource {
  if (thread === null) return { kind: "known", tokens: null };
  if ((thread.activityRunStatus ?? null) !== null) {
    return { kind: "known", tokens: thread.activityTokensUsed ?? null };
  }
  return {
    kind: "read",
    input: { threadId: thread.id, revision: DateTime.formatIso(thread.updatedAt) },
  };
}

/** String encoding of `jobAgentTokenSource` for primitive-equality atom selectors. */
export function encodeJobAgentTokenState(shell: EnvironmentThreadShell | null): string {
  if (shell === null) return "";
  const source = jobAgentTokenSource(shell.source);
  return source.kind === "known"
    ? `k:${source.tokens ?? ""}`
    : `r:${source.input.threadId}|${source.input.revision}`;
}

export function decodeJobAgentTokenState(
  state: string,
  fallback: OrchestrationV2ThreadShell | null,
): JobAgentTokenSource {
  if (state.startsWith("k:")) {
    const raw = state.slice(2);
    return { kind: "known", tokens: raw === "" ? null : Number(raw) };
  }
  if (state.startsWith("r:")) {
    const split = state.indexOf("|");
    if (split > 2) {
      return {
        kind: "read",
        input: {
          threadId: state.slice(2, split) as ThreadId,
          revision: state.slice(split + 1),
        },
      };
    }
  }
  return jobAgentTokenSource(fallback);
}

/**
 * Totals of the tree, plus agents only the parent's own records know: those with no thread.
 * `tokens` sums only reported cumulative `totalTokens` (never context `activityTokensUsed`, which
 * does not add up across agents).
 */
export function jobTotals(
  job: JobTree,
  rows: ReadonlyArray<ThreadSubagentOverviewRow> = [],
): JobTotals {
  const inTree = new Set(
    job.nodes.map((node) =>
      scopedThreadKey({ environmentId: node.thread.environmentId, threadId: node.thread.id }),
    ),
  );
  const working = workingIn(rows);
  const reportedTotalTokens = (row: ThreadSubagentOverviewRow): number | null =>
    row.workflowGroup?.workflow.usage?.totalTokens ?? row.subagent?.totalTokens ?? null;
  const recordedTokens = new Map(
    rows.map((row) => [jobRowKey(job.root.environmentId, row), reportedTotalTokens(row)]),
  );
  let running = 0;
  let total = job.nodes.length;
  let tokens: number | null = null;
  const addTokens = (count: number | null | undefined) => {
    if (count != null) tokens = (tokens ?? 0) + count;
  };
  for (const node of job.nodes) {
    if (working(node)) running += 1;
    addTokens(
      recordedTokens.get(
        scopedThreadKey({ environmentId: node.thread.environmentId, threadId: node.thread.id }),
      ),
    );
  }
  // Rows the tree has no shell for, such as ones only a projection knows.
  const counted = new Set(inTree);
  for (const row of rows) {
    const key = jobRowKey(job.root.environmentId, row);
    if (key !== null) {
      if (counted.has(key)) continue;
      counted.add(key);
    }
    total += 1;
    if (row.active) running += 1;
    addTokens(reportedTotalTokens(row));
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
 * Stops each row and remaining running agents, parents first. Leaves the root chat alone unless
 * `options.includeRoot` is true. `unstoppable` counts running agents nothing here can stop.
 */
export function planJobStop(
  job: JobTree,
  rows: ReadonlyArray<ThreadSubagentOverviewRow> = [],
  options?: { readonly includeRoot?: boolean },
): { readonly targets: ReadonlyArray<JobStopTarget>; readonly unstoppable: number } {
  const includeRoot = options?.includeRoot === true;
  if (includeRoot) {
    const unavailable = job.nodes.filter(
      (node) =>
        isJobNodeWorking(node) &&
        (!node.ours ||
          (node.thread.environmentId !== job.root.environmentId &&
            node.thread.connectionPhase !== undefined &&
            node.thread.connectionPhase !== "connected")),
    );
    const represented = new Set(
      job.nodes.map((node) =>
        scopedThreadKey({ environmentId: node.thread.environmentId, threadId: node.thread.id }),
      ),
    );
    const unrepresented = rows.filter(
      (row) =>
        row.active &&
        row.stopTarget === null &&
        jobRowKey(job.root.environmentId, row) !== null &&
        !represented.has(jobRowKey(job.root.environmentId, row)!),
    );
    return {
      targets: [
        {
          kind: "thread",
          environmentId: job.root.environmentId,
          input: { threadId: job.root.threadId, wholeJob: true },
        },
      ],
      unstoppable: unavailable.length + unrepresented.length,
    };
  }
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
  // The server stops the lead and recursively stops its recorded delegated tasks. Sending
  // descendant stops as well can interrupt new work after the recursive stop reaches it.
  return { targets, unstoppable };
}
