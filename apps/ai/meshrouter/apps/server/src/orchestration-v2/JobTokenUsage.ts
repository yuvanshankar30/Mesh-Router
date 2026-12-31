import { TurnItemId, type EventId, type ThreadId } from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@meshrouter/contracts/orchestrationV2";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

export const CanChangeJobTokenBudget = Context.Reference("CanChangeJobTokenBudget", {
  defaultValue: () => false,
});

export interface JobUsageTurn {
  readonly id: string;
  readonly nativeParentTurnId: string | null;
  readonly nativeTaskParentTurnId?: string | null;
  readonly usageStatus: string | null;
  readonly localCommand: number | null;
  readonly hasSubagents: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly otherInputTokens: number | null;
  readonly otherOutputTokens: number | null;
  readonly remoteTask: number;
}

export const JOB_TOKEN_LOWER_BOUND =
  "Some providers or linked environments did not report complete token usage. The total is a lower bound.";

export const JOB_TOKEN_WARNING_TITLE = "Job token budget warning";
export const JOB_TOKEN_WARNING = "This job is near or at its token budget.";
export const jobTokenWarningItemId = (threadId: ThreadId) =>
  TurnItemId.make(`turn-item:job-token-warning:${threadId}`);

export const pendingJobTokenWarning = (
  store: Pick<ProjectionStoreV2Shape, "getTurnItem">,
  threadId: ThreadId,
) =>
  store
    .getTurnItem({ threadId, itemId: jobTokenWarningItemId(threadId) })
    .pipe(
      Effect.map((warning) =>
        warning?.type === "system_notice" && warning.jobTokenWarningDelivered !== true
          ? warning
          : undefined,
      ),
    );

export const jobTokenWarningDeliveryEvent = (
  warning: Extract<OrchestrationV2TurnItem, { type: "system_notice" }>,
  delivered: boolean,
  id: EventId,
  occurredAt: DateTime.Utc,
): OrchestrationV2DomainEvent => ({
  id,
  type: "turn-item.updated",
  threadId: warning.threadId,
  ...(warning.runId === null ? {} : { runId: warning.runId }),
  occurredAt,
  payload: { ...warning, jobTokenWarningDelivered: delivered },
});

export const jobBudgetWarningReached = (used: number, budget: number) =>
  used >= budget - Math.max(1, Math.floor(budget / 5));

export function summarizeJobUsage(rows: ReadonlyArray<JobUsageTurn>, hasExternalLead: boolean) {
  const turns = new Map(rows.filter((row) => !row.remoteTask).map((row) => [row.id, row]));
  const nativeParent = (turn: JobUsageTurn) =>
    turn.nativeParentTurnId ?? turn.nativeTaskParentTurnId ?? null;
  const nativeParents = new Set([...turns.values()].map(nativeParent));
  let lowerBound = hasExternalLead || rows.some((row) => row.remoteTask !== 0);
  let usedTokens = 0;
  const coversNativeWork = (turn: JobUsageTurn) =>
    turn.otherInputTokens !== null || turn.otherOutputTokens !== null;
  for (const turn of turns.values()) {
    const seen = new Set([turn.id]);
    let parent = nativeParent(turn);
    let covered = false;
    while (parent !== null && !seen.has(parent)) {
      seen.add(parent);
      const owner = turns.get(parent);
      if (owner === undefined) break;
      if ((owner.otherInputTokens ?? 0) + (owner.otherOutputTokens ?? 0) > 0) {
        covered = true;
        break;
      }
      parent = nativeParent(owner);
    }
    if (covered || turn.localCommand) continue;
    usedTokens +=
      (turn.inputTokens ?? 0) +
      (turn.outputTokens ?? 0) +
      (turn.otherInputTokens ?? 0) +
      (turn.otherOutputTokens ?? 0);
    if (
      turn.usageStatus !== "complete" ||
      (turn.hasSubagents && !coversNativeWork(turn) && !nativeParents.has(turn.id))
    ) {
      lowerBound = true;
    }
  }
  return {
    usedTokens: Math.min(usedTokens, Number.MAX_SAFE_INTEGER),
    lowerBound,
    ...(lowerBound ? { message: JOB_TOKEN_LOWER_BOUND } : {}),
  };
}
