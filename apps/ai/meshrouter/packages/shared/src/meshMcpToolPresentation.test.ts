import { OLD_MCP_SERVER, OLD_MCP_SERVER_DIRECT } from "@meshrouter/contracts/legacyNames";
import { oldToolName, otherToolName } from "@meshrouter/contracts/mcpNames";
import { MCP_SERVER } from "@meshrouter/contracts/names";
import { describe, expect, it } from "vite-plus/test";

import {
  MESH_MCP_TOOL_NAMES,
  resolveMeshMcpSummaryAction,
  resolveMeshMcpToolPresentation,
} from "./meshMcpToolPresentation.ts";

describe("resolveMeshMcpToolPresentation", () => {
  it("recognizes every MeshRouter tool across provider prefixes and completion suffixes", () => {
    for (const tool of MESH_MCP_TOOL_NAMES) {
      const presentation = resolveMeshMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__meshrouter__",
        "mcp__meshrouter__",
        "mcp__meshrouter__",
        "MeshRouter.",
        "meshrouter.",
        "meshrouter-direct.",
        "mcp__meshrouter_direct__",
        "meshrouter/",
        "meshrouter:",
        "mcp_meshrouter_",
        "MeshRouter ",
        "meshrouter · ",
      ]) {
        expect(resolveMeshMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveMeshMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

it("shows a call the same under its old and its new name", () => {
  for (const tool of MESH_MCP_TOOL_NAMES) {
    const presentation = resolveMeshMcpToolPresentation(tool);
    for (const name of new Set([oldToolName(tool), otherToolName(tool) ?? tool])) {
      for (const server of [OLD_MCP_SERVER, OLD_MCP_SERVER_DIRECT, MCP_SERVER]) {
        expect(resolveMeshMcpToolPresentation(`mcp__${server}__${name}`), name).toEqual(
          presentation,
        );
      }
    }
  }
});

describe("resolveMeshMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveMeshMcpSummaryAction("mcp__meshrouter__mesh_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveMeshMcpSummaryAction("mesh_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveMeshMcpSummaryAction("mesh_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveMeshMcpSummaryAction("mesh_thread_configure", {})).toBe("thread-configuration");
    expect(
      resolveMeshMcpSummaryAction("mesh_thread_configure", {
        toolName: "mesh_thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveMeshMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveMeshMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
