import type { ThreadRuntimeSummary } from "@meshrouter/client-runtime/state/models";
import type { ThreadFeedEntry } from "@meshrouter/client-runtime/work-log/thread-feed";
import type { RunId } from "@meshrouter/contracts/baseSchemas";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@meshrouter/shared/usageLimits";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

/** A usage limit has its own card. Older servers report a ChatGPT one as a provider error. */
function isUsageLimit(failureClass: unknown, code: unknown) {
  return (
    failureClass === "usage_limit" ||
    code === CHATGPT_USAGE_LIMIT_CODE ||
    code === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE
  );
}

/**
 * The error a failed chat shows when it is opened, or null for no notice: a newer turn is running,
 * or the usage limit or missing folder card already says what happened.
 */
export function failedRunNotice(
  runtime:
    | Pick<
        ThreadRuntimeSummary,
        "status" | "activeRunId" | "lastError" | "lastErrorClass" | "lastErrorCode"
      >
    | null
    | undefined,
  workspaceMissing: boolean,
  resolve: MessageResolver = mSource,
): { readonly message: string } | null {
  if (
    runtime?.status !== "failed" ||
    runtime.activeRunId != null ||
    workspaceMissing ||
    isUsageLimit(runtime.lastErrorClass, runtime.lastErrorCode)
  )
    return null;
  return { message: runtime.lastError?.trim() || resolve(msg("This run failed.")) };
}

/** The failed turns whose fold row says so. */
export function failedFoldRunIds(
  feed: ReadonlyArray<ThreadFeedEntry>,
  failedRunIds: ReadonlySet<RunId>,
): ReadonlySet<RunId> {
  if (failedRunIds.size === 0) return failedRunIds;
  const failed = new Set(failedRunIds);
  for (const entry of feed) {
    if (entry.type !== "activity-group") continue;
    for (const { projectedItem } of entry.activities) {
      const { item } = projectedItem;
      if (
        item.type === "error" &&
        item.runId !== null &&
        isUsageLimit(item.failure.class, item.failure.code)
      )
        failed.delete(item.runId);
    }
  }
  return failed;
}
