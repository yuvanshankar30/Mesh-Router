import { describe, expect, it } from "vite-plus/test";

import { OLD_MCP_SERVER, OLD_MCP_SERVERS, OLD_TOOL } from "./legacyNames.ts";
import { isOwnMcpServer, oldQualifiedToolName, oldToolName, otherToolName } from "./mcpNames.ts";
import { MCP_SERVER, MCP_SERVER_DIRECT, TOOL } from "./names.ts";

describe("MeshRouter's own tools", () => {
  it("belong to the server under its new and old names", () => {
    for (const name of [MCP_SERVER, MCP_SERVER_DIRECT, ...OLD_MCP_SERVERS])
      expect(isOwnMcpServer(name)).toBe(true);
    expect(isOwnMcpServer(`${MCP_SERVER}-2`)).toBe(false);
  });

  it("have the same tool under the other prefix", () => {
    expect(otherToolName(`${OLD_TOOL}thread_list`)).toBe(`${TOOL}thread_list`);
    expect(otherToolName(`${TOOL}thread_list`)).toBe(`${OLD_TOOL}thread_list`);
    expect(otherToolName("html_render")).toBeUndefined();
    expect(oldToolName("html_render")).toBe("html_render");
  });

  it("are saved and sent under the names older phones and computers know", () => {
    expect(oldQualifiedToolName(`mcp__${MCP_SERVER}__${TOOL}thread_list`)).toBe(
      `mcp__${OLD_MCP_SERVER}__${OLD_TOOL}thread_list`,
    );
    expect(oldQualifiedToolName(`${MCP_SERVER}.html_render`)).toBe(`${OLD_MCP_SERVER}.html_render`);
    expect(oldQualifiedToolName(`${TOOL}thread_list`)).toBe(`${OLD_TOOL}thread_list`);
    expect(oldQualifiedToolName("mcp__github__mesh_list")).toBe("mcp__github__mesh_list");
    expect(oldQualifiedToolName("Bash")).toBe("Bash");
  });
});
