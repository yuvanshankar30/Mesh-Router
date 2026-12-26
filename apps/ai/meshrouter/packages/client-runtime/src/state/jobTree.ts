import type { NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { mSource } from "gt-i18n";
import type { M } from "gt-i18n";
import * as DateTime from "effect/DateTime";

import { latestProviderTurnTokenUsage } from "./contextWindow.ts";
import { resolveProviderInstanceDisplayName } from "./providerInstanceDisplay.ts";
import { resolveSubagentMetadata } from "./subagentDisplay.ts";
import {
  deriveThreadSubagentsOverview,
  normalizeSubagentStatus,
  type ThreadSubagentOverviewRow,
  type ThreadSubagentsOverview,
} from "./threadSubagents.ts";

/** Whether a thread does part of another thread's job. A side chat is a conversation of its own. */
export const isJobHelperLineage = (lineage: OrchestrationV2ThreadShell["lineage"]): boolean =>
  lineage.relationshipToParent === "subagent" &&
  lineage.sideChat !== true &&
  lineage.parentThreadId !== null;

/**
 * The thread that leads the job `threadId` works in: its topmost ancestor through subagent
 * launches, or the thread itself. `lineage.rootThreadId` is no substitute, since a fork keeps the
 * root of the thread it left. An ancestor missing from `shells` ends the walk below it.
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
    if (parentId === null || seen.has(parentId) || !shells.has(parentId)) return leadId;
    seen.add(parentId);
    leadId = parentId;
  }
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

export interface JobAgentRow {
  readonly kind: "agent";
  readonly key: string;
  readonly depth: number;
  readonly agent: ThreadSubagentOverviewRow;
}

export type JobTreeRow = JobLeadRow | JobAgentRow;

export interface JobTree {
  /** The lead, then every agent under the one that started it. */
  readonly rows: ReadonlyArray<JobTreeRow>;
  readonly overview: ThreadSubagentsOverview;
  /** Input for `interruptTurn` that stops the lead and everything under it; null once all ended. */
  readonly stopTarget: { readonly threadId: ThreadId } | null;
}

function leadRow(thread: OrchestrationV2ThreadShell): JobLeadRow {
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

/** A whole job as one tree: the lead thread and its subagents, theirs, and so on. */
export function deriveJobTree(input: {
  readonly leadThreadId: ThreadId;
  readonly leadShell: OrchestrationV2ThreadShell | null;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "runs" | "subagents"> | null;
  /** Every subagent shell under the lead. */
  readonly shells: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly reopenedRemoteTaskIds?: ReadonlySet<NodeId> | undefined;
  readonly isThreadHidden?: ((threadId: ThreadId) => boolean) | undefined;
  readonly childShellsComplete?: boolean | undefined;
  readonly resolve?: M;
}): JobTree {
  const { leadThreadId, leadShell, ...overviewInput } = input;
  const overview = deriveThreadSubagentsOverview({
    ...overviewInput,
    currentThreadId: leadThreadId,
  });
  const lead = leadShell === null ? null : leadRow(leadShell);
  const agentDepth = lead === null ? 0 : 1;
  return {
    rows: [
      ...(lead === null ? [] : [lead]),
      ...overview.rows.map(
        (agent): JobAgentRow => ({
          kind: "agent",
          key: agent.key,
          depth: agent.depth + agentDepth,
          agent,
        }),
      ),
    ],
    overview,
    stopTarget:
      lead?.active === true || overview.liveCount > 0 ? { threadId: leadThreadId } : null,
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
