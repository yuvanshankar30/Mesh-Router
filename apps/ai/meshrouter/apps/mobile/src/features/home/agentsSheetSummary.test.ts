import { jobOutcomeCounts } from "@t3tools/client-runtime/state/job-tree";
import type { ThreadSubagentOverviewRow } from "@t3tools/client-runtime/state/thread-subagents";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { agentsSheetFailureCount } from "./agentsSheetSummary";

type JobOutcomeNode = Parameters<typeof jobOutcomeCounts>[0][number];

function node(id: string, state: string): JobOutcomeNode {
  return { thread: { id: ThreadId.make(id), source: { status: "running" } }, state };
}

function row(
  id: string,
  status: ThreadSubagentOverviewRow["status"],
  active: boolean,
): ThreadSubagentOverviewRow {
  return {
    key: id,
    depth: 1,
    parentThreadId: ThreadId.make("lead"),
    childThreadId: ThreadId.make(id),
    subagent: null,
    rawSubagent: null,
    childShell: null,
    workflowGroup: null,
    stopTarget: null,
    status,
    active,
    subtreeActive: active,
    childCount: 0,
    startedAt: null,
    completedAt: null,
    updatedAt: null,
    sortTimeMs: 0,
  };
}

describe("agents sheet summary", () => {
  it("counts failed rows and failed tree nodes once, ignoring active helpers", () => {
    expect(agentsSheetFailureCount([node("one", "failed"), node("two", "done")], [])).toBe(1);
    expect(
      agentsSheetFailureCount(
        [node("one", "running"), node("two", "done")],
        [
          row("one", "failed", false),
          row("two", "completed", false),
          row("three", "failed", true),
        ],
      ),
    ).toBe(1);
    expect(agentsSheetFailureCount([node("one", "done")], [row("one", "completed", false)])).toBe(
      0,
    );
  });
});
