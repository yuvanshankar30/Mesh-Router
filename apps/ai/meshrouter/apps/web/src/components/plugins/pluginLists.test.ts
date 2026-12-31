import type { PluginItem } from "@meshrouter/contracts/plugins";
import { mSource } from "gt-react";
import { TagIcon } from "lucide-react";
import { describe, expect, it } from "vite-plus/test";

import { pluginCategoryIcon, pluginCategoryName } from "./pluginCategories";
import {
  installedPluginIds,
  isPluginInstalled,
  joinPluginPages,
  pluginListKey,
  pluginSearchInput,
  registryQueryOf,
  showsPluginResults,
} from "./pluginLists";
import { pluginAgentName, pluginTypeLabel } from "./pluginText";

const item = (id: string): PluginItem => ({ id, kind: "plugin", name: id, agents: [] });

describe("which list an address names", () => {
  it("is the same under an open item and under Your plugins", () => {
    expect(pluginListKey({ view: "popular", item: "plugin:a@b" })).toBe(
      pluginListKey({ view: "popular" }),
    );
    expect(pluginListKey({ view: "installed" })).toBe(pluginListKey({}));
    expect(pluginListKey({ q: "a" })).not.toBe(pluginListKey({ q: "ab" }));
  });

  it("has rows for a query, a filter or a list, not for the front page or its tiles", () => {
    expect(showsPluginResults({})).toBe(false);
    expect(showsPluginResults({ kind: "skills" })).toBe(false);
    expect(showsPluginResults({ view: "categories" })).toBe(false);
    expect(showsPluginResults({ view: "marketplaces" })).toBe(false);
    for (const search of [
      { q: "a" },
      { view: "all" },
      { view: "featured" },
      { category: "database" },
      { marketplace: "example-tools" },
      { agent: "codex" },
      { order: "name" },
    ] as const) {
      expect(showsPluginResults(search)).toBe(true);
    }
  });

  it("asks the open registry from three letters, and not for what it cannot narrow by", () => {
    expect(registryQueryOf({ q: "no" })).toBeNull();
    expect(registryQueryOf({ q: " no " })).toBeNull();
    expect(registryQueryOf({ q: " not " })).toBe("not");
    expect(registryQueryOf({ q: "notes", kind: "connectors" })).toBe("notes");
    for (const narrowed of [
      { kind: "skills" },
      { category: "database" },
      { marketplace: "example-tools" },
      { agent: "codex" },
    ] as const) {
      expect(registryQueryOf({ q: "notes", ...narrowed })).toBeNull();
    }
  });

  it("asks for the section, filters, order and offset the address holds", () => {
    expect(
      pluginSearchInput({ view: "updated", kind: "connectors", order: "name", q: " a " }, 60),
    ).toEqual({ query: "a", kind: "connectors", section: "updated", sort: "name", offset: 60 });
    expect(pluginSearchInput({ view: "all", agent: "Not An Agent" }, 0)).toEqual({
      kind: "all",
      offset: 0,
    });
  });
});

describe("joined pages", () => {
  it("shows an item once, however many pages carry it", () => {
    expect(
      joinPluginPages([
        [item("a"), item("b")],
        [item("b"), item("c")],
      ]).map((page) => page.map(({ id }) => id)),
    ).toEqual([["a", "b"], ["c"]]);
  });
});

describe("installed marks", () => {
  it("match a row by its own id or by another name it is installed under", () => {
    const ids = installedPluginIds([
      { itemId: "plugin:notes@example-tools", pluginId: "notes@example-tools" },
      { pluginId: "tasks@other-tools" },
    ]);
    expect(isPluginInstalled({ id: "plugin:notes@example-tools" }, ids)).toBe(true);
    expect(
      isPluginInstalled({ id: "plugin:tasks@example-tools", aliases: ["tasks@other-tools"] }, ids),
    ).toBe(true);
    expect(isPluginInstalled({ id: "plugin:tasks@example-tools" }, ids)).toBe(false);
  });
});

describe("names", () => {
  it("translates the categories it knows and keeps the publisher's word for the rest", () => {
    expect(pluginCategoryName({ id: "database", name: "database" }, mSource)).toBe("Databases");
    expect(pluginCategoryName({ id: "frogs", name: "Frogs" }, mSource)).toBe("Frogs");
    expect(pluginCategoryName({ id: "toString", name: "toString" }, mSource)).toBe("toString");
    expect(pluginCategoryIcon("frogs")).toBe(TagIcon);
    expect(pluginCategoryIcon("database")).not.toBe(TagIcon);
  });

  it("names what a row is and whose it is", () => {
    expect(pluginTypeLabel({ kind: "mcp" }, mSource)).toBe("MCP server");
    expect(pluginTypeLabel({ kind: "plugin" }, mSource)).toBe("Plugin");
    expect(pluginTypeLabel({ kind: "plugin", parts: ["mcp", "skills"] }, mSource)).toBe(
      "Connector, Skills",
    );
    expect(pluginAgentName("claudeAgent")).toBe("Claude");
    expect(pluginAgentName("codex")).toBe("Codex");
  });
});
