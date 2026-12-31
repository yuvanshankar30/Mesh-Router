import type { ThreadFeedEntry } from "@meshrouter/client-runtime/work-log/thread-feed";
import { RunId } from "@meshrouter/contracts/baseSchemas";
import { CHATGPT_USAGE_LIMIT_CODE } from "@meshrouter/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { failedFoldRunIds, failedRunNotice } from "./failedRun";

const failed = {
  status: "failed",
  activeRunId: null,
  lastError: "The model is overloaded.",
  lastErrorClass: "provider_error",
  lastErrorCode: null,
} as const;

describe("the failed chat notice", () => {
  it("shows the last error, or else that the run failed", () => {
    expect(failedRunNotice(failed, false)).toEqual({ message: "The model is overloaded." });
    const unexplained = { message: "This run failed." };
    expect(failedRunNotice({ ...failed, lastError: null }, false)).toEqual(unexplained);
    expect(failedRunNotice({ ...failed, lastError: "  " }, false)).toEqual(unexplained);
  });

  it("stays away when another card says why, or the chat has moved on", () => {
    expect(failedRunNotice(failed, true)).toBeNull();
    expect(failedRunNotice({ ...failed, lastErrorClass: "usage_limit" }, false)).toBeNull();
    expect(
      failedRunNotice({ ...failed, lastErrorCode: CHATGPT_USAGE_LIMIT_CODE }, false),
    ).toBeNull();
    expect(failedRunNotice({ ...failed, activeRunId: RunId.make("run-2") }, false)).toBeNull();
    expect(failedRunNotice({ ...failed, status: "completed" }, false)).toBeNull();
    expect(failedRunNotice(null, false)).toBeNull();
  });
});

describe("failed fold rows", () => {
  const error = (run: string, failureClass: string) => ({
    projectedItem: {
      item: { type: "error", runId: RunId.make(run), failure: { class: failureClass, code: null } },
    },
  });

  it("leaves a usage limit to its own card", () => {
    const feed = [
      {
        type: "activity-group",
        activities: [error("run-1", "provider_error"), error("run-2", "usage_limit")],
      },
    ] as unknown as ReadonlyArray<ThreadFeedEntry>;
    const ids = new Set([RunId.make("run-1"), RunId.make("run-2")]);
    expect([...failedFoldRunIds(feed, ids)]).toEqual(["run-1"]);
  });
});
