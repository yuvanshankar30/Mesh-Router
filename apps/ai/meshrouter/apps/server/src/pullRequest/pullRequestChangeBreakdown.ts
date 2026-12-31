import type { PullRequestChangeBreakdown } from "@meshrouter/contracts/pullRequest";
import { summarizeChangedFiles } from "@meshrouter/shared/changedFileKind";
import type { ProviderFileStats } from "@meshrouter/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
