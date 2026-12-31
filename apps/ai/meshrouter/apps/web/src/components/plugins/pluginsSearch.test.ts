import { describe, expect, it } from "vite-plus/test";

import { readPluginsSearch } from "./pluginsSearch";

describe("the plugins address", () => {
  it("keeps what it knows", () => {
    expect(
      readPluginsSearch({
        env: "environment-a",
        item: "plugin:notes@example-tools",
        view: "popular",
        q: "notes",
        kind: "skills",
        category: "database",
        marketplace: "example-tools",
        agent: "codex",
        order: "installs",
      }),
    ).toEqual({
      env: "environment-a",
      item: "plugin:notes@example-tools",
      view: "popular",
      q: "notes",
      kind: "skills",
      category: "database",
      marketplace: "example-tools",
      agent: "codex",
      order: "installs",
    });
  });

  it("drops unknown, empty and overlong values, and the pull requests' `sort`", () => {
    const read = readPluginsSearch({
      view: "trending",
      kind: "all",
      order: "stars",
      sort: "installs",
      q: "   ",
      category: "x".repeat(101),
      item: 7,
    });
    expect(Object.values(read).filter((value) => value !== undefined)).toEqual([]);
  });

  it("reads a query of digits, which arrives as a number", () => {
    expect(readPluginsSearch({ q: 2048 }).q).toBe("2048");
  });
});
