import type { InstalledPlugin } from "@meshrouter/contracts/plugins";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  accountsWith,
  frontEntries,
  groupInstalled,
  pluginsFrom,
  savedServerName,
  type InstalledSources,
} from "./installedItems";

const plugin = (name: string, over: Partial<InstalledPlugin> = {}): InstalledPlugin => ({
  targetId: ProviderInstanceId.make("claudeAgent"),
  pluginId: `${name}@example-tools`,
  itemId: `plugin:${name}@example-tools`,
  name,
  marketplace: "example-tools",
  enabled: true,
  canChange: true,
  needsSetup: false,
  ...over,
});
const other = ProviderInstanceId.make("claude-work");
const stdio = (command: string, args: Array<string>) => ({
  enabled: true,
  transport: { type: "stdio" as const, command, args, env: [] },
});
const http = (url: string) => ({
  enabled: true,
  transport: { type: "http" as const, url, headers: [] },
});

const sources: InstalledSources = {
  plugins: [
    plugin("zeta", { newVersion: "2.0.0", parts: ["mcp"] }),
    plugin("alpha", { parts: ["skills"] }),
    plugin("alpha", { targetId: other }),
    plugin("beta", { needsSetup: true }),
    plugin("managed", { needsSetup: true, canChange: false }),
  ],
  skills: [{ name: "notes", places: ["claude"], addedHere: true }],
  servers: { yards: http("https://example.com/mcp"), broken: stdio("npx", ["example"]) },
  gateway: [{ name: "yards", summary: "https://example.com/mcp", signIn: "signed-out" }],
  found: [],
  failed: new Set(["broken"]),
  disabledSkills: ["notes"],
};

describe("groupInstalled", () => {
  it("keeps one row per plugin, with every account that has it", () => {
    const groups = groupInstalled(sources, "all");
    expect(groups.plugins.map((entry) => [entry.name, entry.accounts.length])).toEqual([
      ["alpha", 2],
      ["beta", 1],
      ["managed", 1],
      ["zeta", 1],
    ]);
    expect(groups.skills[0]).toMatchObject({ name: "notes", on: false });
  });

  it("puts what needs something first: sign in, set up, update, did not start", () => {
    expect(
      frontEntries(groupInstalled(sources, "all")).map((entry) => `${entry.name} ${entry.need}`),
    ).toEqual([
      "yards sign-in",
      "beta setup",
      "zeta update",
      "broken failed",
      "alpha null",
      "managed null",
      "notes null",
    ]);
  });

  it("shows only servers and MCP plugins as connectors, only skills as skills", () => {
    const names = (kind: "connectors" | "skills") =>
      frontEntries(groupInstalled(sources, kind))
        .map((entry) => entry.name)
        .sort();
    expect(names("connectors")).toEqual(["broken", "yards", "zeta"]);
    expect(names("skills")).toEqual(["alpha", "notes"]);
  });
});

it("finds a library item's accounts under another marketplace's name too", () => {
  const plugins = [
    plugin("alpha"),
    plugin("alpha", { targetId: other, itemId: "plugin:alpha@mirror", pluginId: "alpha@mirror" }),
    plugin("beta"),
  ];
  expect(
    accountsWith(plugins, { id: "plugin:alpha@example-tools", aliases: ["alpha@mirror"] }),
  ).toHaveLength(2);
});

it("counts a marketplace's plugins once each, however many accounts have them", () => {
  expect(pluginsFrom(sources.plugins, "example-tools")).toBe(4);
  expect(pluginsFrom(sources.plugins, "elsewhere")).toBe(0);
});

it("knows a saved server by its address or command, not by its name", () => {
  const servers = sources.servers;
  expect(savedServerName(servers, http("https://example.com/mcp").transport)).toBe("yards");
  expect(savedServerName(servers, stdio("npx", ["example"]).transport)).toBe("broken");
  expect(savedServerName(servers, stdio("npx", ["example", "--x"]).transport)).toBeUndefined();
  expect(savedServerName(servers, undefined)).toBeUndefined();
});
