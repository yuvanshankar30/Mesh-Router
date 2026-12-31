import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";

import {
  type AgentLibrary,
  libraryOverview,
  mergeLibraries,
  type PluginEntry,
  searchLibrary,
} from "./library.ts";

const NOW = "2026-12-30T12:00:00.000Z";

const entry = (name: string, more: Partial<PluginEntry> = {}): PluginEntry => ({
  pluginId: `${name}@${more.marketplace ?? "example-tools"}`,
  name,
  marketplace: "example-tools",
  folder: `plugins/${name}`,
  repository: "https://github.com/example/tools",
  location: { type: "agent" },
  ...more,
});
const agentLibrary = (
  entries: ReadonlyArray<PluginEntry>,
  more: Partial<AgentLibrary> = {},
): AgentLibrary => ({
  readAt: 0,
  homes: ["/home/example"],
  entries,
  marketplaces: [],
  featured: [],
  ...more,
});
const claudeOnly = (...entries: ReadonlyArray<PluginEntry>) =>
  mergeLibraries({ claudeAgent: agentLibrary(entries) });
const ids = (rows: ReadonlyArray<{ readonly id: string }>) => rows.map(({ id }) => id);

describe("one library from two agents", () => {
  it("shows a plugin both agents list from one place once, with what each knows", () => {
    const library = mergeLibraries({
      claudeAgent: agentLibrary([
        entry("example-notes", { description: "Keeps notes", installs: 7, parts: ["skills"] }),
      ]),
      codex: agentLibrary([
        entry("example-notes", {
          repository: "git@github.com:Example/Tools.git",
          publisher: "Example Owner",
          parts: ["mcp"],
        }),
      ]),
    });
    assert.deepStrictEqual(
      library.rows.map(({ item }) => item),
      [
        {
          id: "plugin:example-notes@example-tools",
          kind: "plugin",
          name: "example-notes",
          description: "Keeps notes",
          publisher: "Example Owner",
          repository: "example/tools",
          agents: [ProviderDriverKind.make("claudeAgent"), ProviderDriverKind.make("codex")],
          marketplace: "example-tools",
          parts: ["mcp", "skills"],
          installs: 7,
        },
      ],
    );
  });

  it("keeps two plugins of one name from two places apart", () => {
    const library = mergeLibraries({
      claudeAgent: agentLibrary([entry("example-notes")]),
      codex: agentLibrary([
        entry("example-notes", { repository: "https://github.com/other/tools" }),
      ]),
    });
    assert.sameMembers(
      [...library.byId.keys()],
      ["plugin:example-notes@example-tools", "plugin:example-notes@example-tools#codex"],
    );
    assert.strictEqual(
      library.byPluginId.codex.get("example-notes@example-tools")?.item.id,
      "plugin:example-notes@example-tools#codex",
    );
  });

  it("folds the directory's second entry of a plugin into the marketplace's own", () => {
    const library = claudeOnly(
      entry("notes-by-place", {
        marketplace: "directory",
        directory: true,
        folder: "plugins/example-notes/",
      }),
      entry("Example Boards", { marketplace: "directory", directory: true, folder: "elsewhere" }),
      entry("only-there", { marketplace: "directory", directory: true, folder: "third" }),
      entry("example-notes"),
      entry("example-boards"),
    );
    assert.deepStrictEqual(
      library.rows.map(({ item }) => [item.id, item.aliases]),
      [
        ["plugin:example-boards@example-tools", ["Example Boards@directory"]],
        ["plugin:example-notes@example-tools", ["notes-by-place@directory"]],
        ["plugin:only-there@directory", undefined],
      ],
    );
    assert.strictEqual(
      library.byPluginId.claudeAgent.get("notes-by-place@directory")?.item.id,
      "plugin:example-notes@example-tools",
    );
  });

  it("does not mix up folders on this computer that have no repository", () => {
    const local = (root: string) => ({
      repository: undefined as never,
      location: { type: "folder" as const, root, path: "plugins/example-notes" },
    });
    const same = mergeLibraries({
      claudeAgent: agentLibrary([entry("example-notes", local("/srv/one"))]),
      codex: agentLibrary([entry("example-notes", local("/srv/one"))]),
    });
    const other = mergeLibraries({
      claudeAgent: agentLibrary([entry("example-notes", local("/srv/one"))]),
      codex: agentLibrary([entry("example-notes", local("/srv/two"))]),
    });
    assert.strictEqual(same.rows.length, 1);
    assert.strictEqual(other.rows.length, 2);
  });
});

describe("the front page", () => {
  const popular = Array.from({ length: 14 }, (_, index) =>
    entry(`popular-${String(index).padStart(2, "0")}`, {
      installs: 1_000 - index,
      parts: ["skills"],
      category: "Productivity",
    }),
  );
  const library = mergeLibraries({
    claudeAgent: agentLibrary(
      [
        ...popular,
        entry("server", { installs: 5, parts: ["mcp", "skills"], category: "Developer Tools" }),
        entry("nameless", {
          repository: undefined as never,
          updatedAt: "2026-12-29T00:00:00.000Z",
        }),
        entry("future", { publisher: "Example Owner", updatedAt: "2027-06-01T00:00:00.000Z" }),
        ...[1, 2, 3].map((day) =>
          entry(`news-${day}`, {
            publisher: "Example Owner",
            updatedAt: `2026-12-0${day}T00:00:00.000Z`,
          }),
        ),
      ],
      {
        installsAsOf: "2026-12-25T00:00:00.000Z",
        marketplaces: [
          {
            home: "/home/example",
            list: [
              {
                name: "example-tools",
                source: "example/tools",
                local: false,
                count: 0,
                canRemove: true,
              },
            ],
          },
        ],
      },
    ),
    codex: agentLibrary([], { featured: ["server@example-tools", "gone@example-tools"] }),
  });

  it("fills each section with what is true, twelve at most, and counts the rest", () => {
    const page = libraryOverview(library, "all", NOW);
    assert.deepStrictEqual(
      page.sections.map(({ id, items, total }) => [id, items.length, total]),
      [
        ["popular", 12, 15],
        ["workflows", 2, 2],
        ["updated", 2, 2],
      ],
    );
    // Two that Popular didn't show already, and none with a server.
    assert.deepStrictEqual(ids(page.sections[1]!.items), [
      "plugin:popular-12@example-tools",
      "plugin:popular-13@example-tools",
    ]);
    // Newest first, two of one publisher, none from tomorrow and none nobody stands behind.
    assert.deepStrictEqual(ids(page.sections[2]!.items), [
      "plugin:news-3@example-tools",
      "plugin:news-2@example-tools",
    ]);
    assert.deepStrictEqual(page.categories, [
      { id: "productivity", name: "Productivity", count: 14 },
      { id: "development", name: "Development", count: 1 },
    ]);
    assert.deepStrictEqual(page.marketplaces, [{ name: "example-tools", count: 20 }]);
    assert.strictEqual(page.total, 20);
    assert.strictEqual(page.installsAsOf, "2026-12-25T00:00:00.000Z");
  });

  it("shows what Codex features when Codex lists it", () => {
    const featured = mergeLibraries({
      codex: agentLibrary([entry("server"), entry("second")], {
        featured: ["second@example-tools", "gone@example-tools", "server@example-tools"],
      }),
    });
    const [section] = libraryOverview(featured, "all", NOW).sections;
    assert.strictEqual(section?.id, "featured");
    assert.deepStrictEqual(ids(section!.items), [
      "plugin:second@example-tools",
      "plugin:server@example-tools",
    ]);
  });

  it("keeps connectors and skills apart", () => {
    const connectors = libraryOverview(library, "connectors", NOW);
    assert.strictEqual(connectors.total, 1);
    assert.deepStrictEqual(ids(connectors.sections[0]!.items), ["plugin:server@example-tools"]);
    assert.strictEqual(libraryOverview(library, "skills", NOW).total, 15);
  });
});

describe("search", () => {
  const library = claudeOnly(
    entry("said-only", { description: "Talks to notes", installs: 900 }),
    entry("boards", { repository: "https://github.com/notes/tools", installs: 800 }),
    entry("keynotes", { installs: 700 }),
    entry("team-notes", { installs: 600 }),
    entry("notes-plus", { installs: 5 }),
    entry("notes-extra", { installs: 6 }),
    entry("notes", {}),
    entry("cafe", { title: "Café Board", publisher: "Example Owner" }),
  );
  const search = (query: string, more = {}) =>
    ids(searchLibrary(library, { query, kind: "all", offset: 0, ...more }, NOW).items).map((id) =>
      id.slice("plugin:".length, -"@example-tools".length),
    );

  it("puts the name before where it is from and what it says, then the most installed", () => {
    assert.deepStrictEqual(search("Notes"), [
      "notes",
      "notes-extra",
      "notes-plus",
      "team-notes",
      "keynotes",
      "boards",
      "said-only",
    ]);
  });

  it("needs every word, in any case and without accents", () => {
    assert.deepStrictEqual(search("CAFE owner"), ["cafe"]);
    assert.deepStrictEqual(search("café"), ["cafe"]);
    assert.deepStrictEqual(search("cafe nobody"), []);
  });

  it("sorts another way when asked", () => {
    assert.deepStrictEqual(search("notes", { sort: "installs" }).slice(0, 2), [
      "said-only",
      "boards",
    ]);
    assert.strictEqual(search("notes", { sort: "name" })[0], "boards");
  });

  it("finds the one among ten thousand, a page at a time", () => {
    const many = claudeOnly(
      ...Array.from({ length: 10_000 }, (_, index) =>
        entry(`tool-${index}`, { description: "Does an example thing", installs: index }),
      ),
    );
    const input = { kind: "all" as const, query: "tool-777", offset: 0 };
    assert.deepStrictEqual(
      searchLibrary(many, input, NOW)
        .items.slice(0, 2)
        .map(({ name }) => name),
      ["tool-777", "tool-7779"],
    );
    const page = searchLibrary(many, { ...input, query: "example thing", offset: 9_990 }, NOW);
    assert.strictEqual(page.total, 10_000);
    assert.strictEqual(page.items.length, 10);
  });
});

it("says how many plugins a kind leaves out because nothing says what is in them", () => {
  const library = claudeOnly(
    entry("example-notes", { parts: ["skills"] }),
    entry("example-board", { parts: ["mcp"] }),
    entry("example-secret-notes"),
    entry("example-closed"),
  );
  assert.strictEqual(libraryOverview(library, "all", NOW).unknown, undefined);
  assert.strictEqual(libraryOverview(library, "connectors", NOW).unknown, 2);
  const search = (more: object) =>
    searchLibrary(library, { kind: "skills", offset: 0, ...more }, NOW);
  assert.strictEqual(search({}).unknown, 2);
  assert.strictEqual(search({ query: "notes" }).unknown, 1);
  assert.strictEqual(search({ query: "board" }).unknown, undefined);
});
