import { jobOutcomeCounts } from "@meshrouter/client-runtime/state/job-tree";
import type { ThreadSubagentOverviewRow } from "@meshrouter/client-runtime/state/thread-subagents";

type JobOutcomeNode = Parameters<typeof jobOutcomeCounts>[0][number];

/** Failed helpers counted in the Agents sheet header, from the rows already in the sheet. */
export function agentsSheetFailureCount(
  nodes: ReadonlyArray<JobOutcomeNode>,
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
): number {
  return jobOutcomeCounts(nodes, rows).failed;
}
