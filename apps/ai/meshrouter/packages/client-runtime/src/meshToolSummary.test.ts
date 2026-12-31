import { describe, expect, it } from "vite-plus/test";

import { summarizeMeshToolCalls, type MeshToolSummaryCall } from "./meshToolSummary.ts";

function completed(input: unknown, output?: unknown): MeshToolSummaryCall {
  return { input, output, outcome: "completed" };
}

describe("summarizeMeshToolCalls", () => {
  it("excludes failed and unfinished sends even if the provider reports completed", () => {
    const calls: MeshToolSummaryCall[] = [
      completed({ threadId: "success" }, { messageId: "ok", threadId: "success" }),
      completed(
        { threadId: "failed" },
        { isError: true, structuredContent: { threadId: "failed" } },
      ),
      completed({ threadId: "failed" }, [
        { type: "text", text: JSON.stringify({ _tag: "OrchestratorMcpFailure" }) },
      ]),
      { input: { threadId: "cancelled" }, output: undefined, outcome: "unfinished" },
    ];
    expect(summarizeMeshToolCalls("thread-send", calls)).toEqual({
      label: "Sent 1 message to 1 chat",
      failedCount: 2,
    });
    expect(summarizeMeshToolCalls("thread-send", [calls[1]!])).toEqual({
      label: "Tried to send 1 message to 1 chat",
      failedCount: 1,
    });
  });

  it("does not confuse a child's failure or wait timeout with failure of the orchestration call", () => {
    const failedChild = { taskId: "task-1", status: "failed", summary: "command not found" };
    expect(
      summarizeMeshToolCalls("delegate", [completed({}, failedChild), completed({}, failedChild)]),
    ).toEqual({
      label: "Delegated 1 task",
      failedCount: 0,
    });
    expect(
      summarizeMeshToolCalls(
        "task-status",
        Array.from({ length: 4 }, () => completed({ taskId: "task-1" }, failedChild)),
      ).label,
    ).toBe("Checked task status 4 times");
    expect(
      summarizeMeshToolCalls("thread-wait", [
        completed({ threadId: "thread-1" }, { threadId: "thread-1", timedOut: true }),
      ]),
    ).toEqual({
      label: "Waited on 1 chat",
      failedCount: 0,
    });
  });
});
