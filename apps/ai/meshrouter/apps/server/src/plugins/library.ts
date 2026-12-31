/**
 * The library's pure half: what each agent lists, merged into one set of rows, and the sections and
 * searches made from it. Nothing here reads a file or runs an agent.
 */
import {
  PluginBlock,
  type PluginCategory,
  type PluginItem,
  type PluginKindFilter,
  PluginPart,
  PLUGINS_PAGE_SIZE,
  type PluginSectionId,
  type PluginsOverview,
  type PluginsSearchInput,
  type PluginsSearchResult,
} from "@meshrouter/contracts/plugins";
import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";

/** The agents whose plugins MeshRouter manages, in the order their entries win. */
export const PLUGIN_AGENTS = ["claudeAgent", "codex"] as const;
export type PluginAgent = (typeof PLUGIN_AGENTS)[number];

/** Refuses a name an agent could take for an option of its command, or for a path. */
export const isPluginName = (name: string) => /^[^\s@\-/\\][^\s@/\\]*$/.test(name);

const DESCRIPTION_MAX_CHARS = 240;
/** Leaves room in an item id for what goes around it. */
const PLUGIN_ID_MAX_CHARS = 480;
const LONG_DESCRIPTION_MAX_CHARS = 4_000;
const SECTION_ITEMS = 12;
const UPDATED_PER_PUBLISHER = 2;

/** Where a plugin's files are. `agent`: only the agent can fetch them. */
export const PluginLocation = Schema.Union([
  /** `path` is inside `root`, the marketplace's folder. */
  Schema.Struct({ type: Schema.Literal("folder"), root: Schema.String, path: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("git"),
    url: Schema.String,
    path: Schema.optionalKey(Schema.String),
    ref: Schema.optionalKey(Schema.String),
    commit: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("agent") }),
]);
export type PluginLocation = typeof PluginLocation.Type;

const Names = Schema.optionalKey(Schema.Array(Schema.String));

/** One plugin as one agent lists it. */
export const PluginEntry = Schema.Struct({
  /** The agent's own name for it, `plugin@marketplace`. */
  pluginId: Schema.String,
  name: Schema.String,
  title: Schema.optionalKey(Schema.String),
  marketplace: Schema.String,
  description: Schema.optionalKey(Schema.String),
  publisher: Schema.optionalKey(Schema.String),
  /** The repository's address; a folder on this computer has none. */
  repository: Schema.optionalKey(Schema.String),
  /** Its folder in the repository or marketplace. */
  folder: Schema.String,
  homepage: Schema.optionalKey(Schema.String),
  documentation: Schema.optionalKey(Schema.String),
  privacy: Schema.optionalKey(Schema.String),
  license: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  commit: Schema.optionalKey(Schema.String),
  category: Schema.optionalKey(Schema.String),
  installs: Schema.optionalKey(Schema.Number),
  updatedAt: Schema.optionalKey(Schema.String),
  parts: Schema.optionalKey(Schema.Array(PluginPart)),
  /** What it brings by name, from a list that says no more than that. */
  names: Schema.optionalKey(
    Schema.Struct({
      hooks: Names,
      mcpServers: Names,
      lspServers: Names,
      skills: Names,
      commands: Names,
      agents: Names,
    }),
  ),
  /** Parts its marketplace declares instead of its own files, without variable values. */
  declares: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  location: PluginLocation,
  blocked: Schema.optionalKey(PluginBlock),
  /** From a list the agent has without anybody adding it. */
  directory: Schema.optionalKey(Schema.Boolean),
  /** The marketplace's address, for an account that has yet to add it. */
  addFrom: Schema.optionalKey(Schema.String),
  /** A picture file in the plugin's folder. */
  logo: Schema.optionalKey(Schema.String),
  /** The marketplace file Codex installs from. A remote catalog has none. */
  marketplaceFile: Schema.optionalKey(Schema.String),
});
export type PluginEntry = typeof PluginEntry.Type;

/** One marketplace of one account. */
export const AccountMarketplace = Schema.Struct({
  name: Schema.String,
  /** What a person sees: `owner/name`, an address, or a folder. */
  source: Schema.String,
  local: Schema.Boolean,
  count: Schema.Number,
  updatedAt: Schema.optionalKey(Schema.String),
  canRemove: Schema.Boolean,
});
export type AccountMarketplace = typeof AccountMarketplace.Type;

/** Everything one agent's accounts list. */
export const AgentLibrary = Schema.Struct({
  readAt: Schema.Number,
  /** The settings folders of the accounts read. */
  homes: Schema.Array(Schema.String),
  entries: Schema.Array(PluginEntry),
  marketplaces: Schema.Array(
    Schema.Struct({ home: Schema.String, list: Schema.Array(AccountMarketplace) }),
  ),
  installsAsOf: Schema.optionalKey(Schema.String),
  featured: Schema.Array(Schema.String),
});
export type AgentLibrary = typeof AgentLibrary.Type;

export type AgentLibraries = { readonly [agent in PluginAgent]?: AgentLibrary | undefined };

export interface LibraryRow {
  /** Replaced when a look inside finds its parts. */
  item: PluginItem;
  readonly entries: { readonly [agent in PluginAgent]?: PluginEntry };
  /** Its place among all rows by name. */
  readonly nameOrder: number;
  /** Lowercase without accents, for search. */
  readonly text: {
    readonly title: string;
    readonly name: string;
    readonly source: string;
    readonly all: string;
  };
}

export interface Library {
  /** Most installs first, then by name. */
  readonly rows: ReadonlyArray<LibraryRow>;
  readonly byId: ReadonlyMap<string, LibraryRow>;
  /** By an agent's own name for the plugin, aliases included. */
  readonly byPluginId: { readonly [agent in PluginAgent]: ReadonlyMap<string, LibraryRow> };
  readonly categories: ReadonlyMap<string, string>;
  readonly marketplaces: ReadonlyArray<{ readonly name: string; readonly count: number }>;
  readonly featured: ReadonlyArray<string>;
  readonly installsAsOf?: string;
}

const shorten = (text: string, limit: number) => {
  const characters = Array.from(text);
  return characters.length <= limit ? text : `${characters.slice(0, limit - 1).join("")}…`;
};

/** A description as rows show it: one line, cut. */
export const shortDescription = (text: string | undefined) => {
  const line = text?.replace(/\s+/g, " ").trim() ?? "";
  return line === "" ? undefined : shorten(line, DESCRIPTION_MAX_CHARS);
};

export const longDescription = (text: string | undefined) => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? undefined : shorten(trimmed, LONG_DESCRIPTION_MAX_CHARS);
};

/** `github.com/owner/name` for every way to write one repository's address. */
const repositoryKey = (address: string) =>
  address
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^([^/:]+):(?!\d+\/)/, "$1/")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();

/** `owner/name` on GitHub, else the address without its scheme. */
export const repositoryLabel = (address: string) => {
  const plain = address
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^([^/:]+):(?!\d+\/)/, "$1/")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  return plain.replace(/^(?:www\.)?github\.com\//i, "");
};

export const folderKey = (folder: string | undefined) =>
  (folder ?? "").replace(/^(?:\.?\/)+/, "").replace(/\/+$/, "");

const squash = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Lowercase and without accents, so "Café" is found by "cafe". */
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

// Codex's word for the category Claude Code calls development.
const CATEGORY_ALIASES: Readonly<Record<string, string>> = { "developer tools": "development" };

const categoryOf = (entry: PluginEntry | undefined) => {
  const text = entry?.category?.replace(/\s+/g, " ").trim().slice(0, 60) ?? "";
  if (text === "") return undefined;
  const id = text.toLowerCase();
  const known = CATEGORY_ALIASES[id];
  const name = known ?? text;
  return { id: known ?? id, name: `${name.charAt(0).toUpperCase()}${name.slice(1)}` };
};

/** Where the plugin comes from, whichever agent lists it. */
const originKeys = (entry: PluginEntry) => {
  const root =
    entry.repository !== undefined
      ? repositoryKey(entry.repository)
      : entry.location.type === "folder"
        ? entry.location.root
        : undefined;
  return root === undefined
    ? undefined
    : { place: `${root}#${folderKey(entry.folder)}`, name: `${root}@${squash(entry.name)}` };
};

const sameSource = (left: PluginEntry, right: PluginEntry) =>
  originKeys(left)?.place === originKeys(right)?.place;

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

const PART_ORDER: ReadonlyArray<PluginPart> = PluginPart.literals;

/** Adds what a look inside found to one row: merging all of them again would hold the server up. */
export const showParts = (row: LibraryRow, found: ReadonlyArray<PluginPart>) => {
  row.item = { ...row.item, parts: PART_ORDER.filter((part) => found.includes(part)) };
};

/** One row per plugin, from what the agents list. `seen` holds the parts of plugins looked into. */
export function mergeLibraries(
  libraries: AgentLibraries,
  seen: ReadonlyMap<string, ReadonlyArray<PluginPart>> = new Map(),
): Library {
  const drafts = new Map<
    string,
    { entries: { [agent in PluginAgent]?: PluginEntry }; aliases: Array<string> }
  >();
  // The directory lists again what an added marketplace has: one row, under the marketplace's name.
  const byPlace = new Map<string, string>();
  const byName = new Map<string, string>();
  const usable = ({ pluginId }: PluginEntry) => pluginId.length <= PLUGIN_ID_MAX_CHARS;
  const claude = (libraries.claudeAgent?.entries ?? []).filter(usable);
  for (const entry of claude) {
    if (entry.directory) continue;
    const id = `plugin:${entry.pluginId}`;
    if (drafts.has(id)) continue;
    drafts.set(id, { entries: { claudeAgent: entry }, aliases: [] });
    const keys = originKeys(entry);
    if (keys === undefined) continue;
    if (!byPlace.has(keys.place)) byPlace.set(keys.place, id);
    if (!byName.has(keys.name)) byName.set(keys.name, id);
  }
  for (const entry of claude) {
    if (!entry.directory) continue;
    const id = `plugin:${entry.pluginId}`;
    if (drafts.has(id)) continue;
    const keys = originKeys(entry);
    const twin = keys && drafts.get(byPlace.get(keys.place) ?? byName.get(keys.name) ?? "");
    if (twin === undefined) drafts.set(id, { entries: { claudeAgent: entry }, aliases: [] });
    else twin.aliases.push(entry.pluginId);
  }
  for (const entry of (libraries.codex?.entries ?? []).filter(usable)) {
    const id = `plugin:${entry.pluginId}`;
    const twin = drafts.get(id);
    if (twin === undefined) drafts.set(id, { entries: { codex: entry }, aliases: [] });
    else if (twin.entries.codex !== undefined) continue;
    else if (sameSource(twin.entries.claudeAgent!, entry)) twin.entries.codex = entry;
    else drafts.set(`${id}#codex`, { entries: { codex: entry }, aliases: [] });
  }

  const categories = new Map<string, string>();
  const rows = [...drafts].map(([id, { entries, aliases }]): Types.Mutable<LibraryRow> => {
    const first = (entries.claudeAgent ?? entries.codex)!;
    const second = entries.claudeAgent === undefined ? undefined : entries.codex;
    const either = <Key extends keyof PluginEntry>(key: Key) => first[key] ?? second?.[key];
    const category = categoryOf(first) ?? categoryOf(second);
    if (category !== undefined && !categories.has(category.id)) {
      categories.set(category.id, category.name);
    }
    const description = shortDescription(either("description"));
    const publisher = either("publisher");
    const repository = first.repository ?? second?.repository;
    const parts = new Set([
      ...(seen.get(id) ?? []),
      ...(first.parts ?? []),
      ...(second?.parts ?? []),
    ]);
    const partsKnown = seen.has(id) || first.parts !== undefined || second?.parts !== undefined;
    const installs = either("installs");
    const updatedAt = either("updatedAt");
    const item: PluginItem = {
      id,
      kind: "plugin",
      name: either("title") ?? first.name,
      ...(description === undefined ? {} : { description }),
      ...(publisher === undefined ? {} : { publisher }),
      ...(repository === undefined ? {} : { repository: repositoryLabel(repository) }),
      agents: PLUGIN_AGENTS.filter((agent) => entries[agent] !== undefined).map((agent) =>
        ProviderDriverKind.make(agent),
      ),
      marketplace: first.marketplace,
      ...(partsKnown ? { parts: PART_ORDER.filter((part) => parts.has(part)) } : {}),
      ...(category === undefined ? {} : { category: category.id }),
      ...(installs === undefined ? {} : { installs }),
      ...(updatedAt === undefined ? {} : { updatedAt }),
      ...(aliases.length === 0 ? {} : { aliases }),
    };
    const title = fold(item.name);
    const name = fold(first.name);
    const source = fold(`${publisher ?? ""}\n${item.repository ?? ""}`);
    return {
      item,
      entries,
      nameOrder: 0,
      text: {
        title,
        name,
        source,
        all: `${title}\n${name}\n${source}\n${fold(description ?? "")}`,
      },
    };
  });
  const byNameOrder = rows.toSorted(
    (left, right) =>
      collator.compare(left.item.name, right.item.name) || (left.item.id < right.item.id ? -1 : 1),
  );
  for (const [index, row] of byNameOrder.entries()) row.nameOrder = index;
  const sorted: ReadonlyArray<LibraryRow> = byNameOrder.toSorted(byInstalls);

  const byPluginId = { claudeAgent: new Map(), codex: new Map() } as {
    readonly [agent in PluginAgent]: Map<string, LibraryRow>;
  };
  for (const row of sorted) {
    for (const agent of PLUGIN_AGENTS) {
      const entry = row.entries[agent];
      if (entry !== undefined) byPluginId[agent].set(entry.pluginId, row);
    }
    for (const alias of row.item.aliases ?? []) byPluginId.claudeAgent.set(alias, row);
  }

  const marketplaces = new Map<string, number>();
  for (const agent of PLUGIN_AGENTS) {
    for (const { list } of libraries[agent]?.marketplaces ?? []) {
      for (const { name } of list) marketplaces.set(name, 0);
    }
  }
  for (const { item } of sorted) {
    const count = marketplaces.get(item.marketplace ?? "");
    if (count !== undefined) marketplaces.set(item.marketplace!, count + 1);
  }
  const installsAsOf = libraries.claudeAgent?.installsAsOf;
  return {
    rows: sorted,
    byId: new Map(sorted.map((row) => [row.item.id, row])),
    byPluginId,
    categories,
    marketplaces: [...marketplaces]
      .map(([name, count]) => ({ name, count }))
      .toSorted((left, right) => collator.compare(left.name, right.name)),
    featured: libraries.codex?.featured ?? [],
    ...(installsAsOf === undefined ? {} : { installsAsOf }),
  };
}

const byInstalls = (left: LibraryRow, right: LibraryRow) =>
  (right.item.installs ?? -1) - (left.item.installs ?? -1) || left.nameOrder - right.nameOrder;

const byUpdate = (left: LibraryRow, right: LibraryRow) => {
  const a = left.item.updatedAt ?? "";
  const b = right.item.updatedAt ?? "";
  return a === b ? left.nameOrder - right.nameOrder : a < b ? 1 : -1;
};

const has = ({ item }: LibraryRow, ...parts: ReadonlyArray<PluginPart>) =>
  item.parts?.some((part) => parts.includes(part)) === true;

const isKind = (row: LibraryRow, kind: PluginKindFilter) =>
  kind === "all" || (kind === "connectors" ? has(row, "mcp") : has(row, "skills", "commands"));

/** Rows a kind leaves out only because nothing says what is in them. */
const unknownRows = (library: Library, kind: PluginKindFilter) =>
  kind === "all" ? [] : library.rows.filter(({ item }) => item.parts === undefined);

/** A section's rows in its own order. */
function sectionRows(
  library: Library,
  section: PluginSectionId,
  kind: PluginKindFilter,
  now: string,
) {
  const rows = library.rows.filter((row) => isKind(row, kind));
  const counted = () => rows.filter(({ item }) => item.installs !== undefined);
  switch (section) {
    case "popular":
      return counted();
    case "workflows": {
      const popular = new Set(counted().slice(0, SECTION_ITEMS));
      return counted().filter(
        (row) => has(row, "skills", "commands", "agents") && !has(row, "mcp") && !popular.has(row),
      );
    }
    case "featured":
      return library.featured.flatMap((id) => {
        const row = library.byPluginId.codex.get(id);
        return row !== undefined && isKind(row, kind) ? [row] : [];
      });
    case "updated": {
      const shown = new Map<string, number>();
      return rows
        .filter(
          ({ item }) =>
            item.updatedAt !== undefined &&
            item.updatedAt <= now &&
            (item.publisher !== undefined || item.installs !== undefined),
        )
        .toSorted(byUpdate)
        .filter(({ item }) => {
          const by = (item.publisher ?? item.repository ?? item.id).toLowerCase();
          const count = shown.get(by) ?? 0;
          shown.set(by, count + 1);
          return count < UPDATED_PER_PUBLISHER;
        });
    }
  }
}

/** The front page. `now` is an ISO time: a date after it is not news but a mistake. */
export function libraryOverview(
  library: Library,
  kind: PluginKindFilter,
  now: string,
): Omit<PluginsOverview, "sources"> {
  const ids: ReadonlyArray<PluginSectionId> =
    kind === "all"
      ? ["popular", "workflows", "featured", "updated"]
      : ["popular", "featured", "updated"];
  const sections = ids.flatMap((id) => {
    const rows = sectionRows(library, id, kind, now);
    return rows.length === 0
      ? []
      : [{ id, items: rows.slice(0, SECTION_ITEMS).map(({ item }) => item), total: rows.length }];
  });
  const rows = library.rows.filter((row) => isKind(row, kind));
  const counts = new Map<string, number>();
  for (const { item } of rows) {
    if (item.category !== undefined)
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  }
  const categories: ReadonlyArray<PluginCategory> = [...counts]
    .map(([id, count]) => ({ id, name: library.categories.get(id) ?? id, count }))
    .toSorted((left, right) => right.count - left.count || collator.compare(left.name, right.name));
  const unknown = unknownRows(library, kind).length;
  return {
    ...(unknown === 0 ? {} : { unknown }),
    sections,
    categories,
    marketplaces: library.marketplaces,
    total: rows.length,
    ...(library.installsAsOf === undefined ? {} : { installsAsOf: library.installsAsOf }),
  };
}

const NOT_FOUND = Number.POSITIVE_INFINITY;

/** 0 the whole name, 1 its start, 2 a word's start, 3 inside it. */
function nameScore(name: string, query: string) {
  if (name === query) return 0;
  let at = name.indexOf(query);
  if (at === 0) return 1;
  for (; at > 0; at = name.indexOf(query, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(name.charAt(at - 1))) return 2;
  }
  return name.includes(query) ? 3 : NOT_FOUND;
}

function matchScore({ text }: LibraryRow, query: string, words: ReadonlyArray<string>) {
  let sum = 0;
  for (const word of words) {
    if (!text.all.includes(word)) return NOT_FOUND;
    const inName = Math.min(nameScore(text.title, word), nameScore(text.name, word));
    sum += inName < NOT_FOUND ? inName : text.source.includes(word) ? 4 : 5;
  }
  return words.length === 1
    ? sum
    : Math.min(nameScore(text.title, query), nameScore(text.name, query), Math.max(sum, 1));
}

/** One page of the rows a search asks for. */
export function searchLibrary(
  library: Library,
  input: PluginsSearchInput,
  now: string,
): PluginsSearchResult {
  const query = fold(input.query ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const words = query === "" ? [] : query.split(" ");
  const matching = (rows: ReadonlyArray<LibraryRow>) =>
    rows.flatMap((row) => {
      const { item } = row;
      const wanted =
        (input.category === undefined || item.category === input.category) &&
        (input.marketplace === undefined || item.marketplace === input.marketplace) &&
        (input.agent === undefined || item.agents.includes(input.agent));
      const score = !wanted ? NOT_FOUND : words.length === 0 ? 0 : matchScore(row, query, words);
      return score === NOT_FOUND ? [] : [{ row, score }];
    });
  const scored = matching(
    input.section === undefined
      ? library.rows.filter((row) => isKind(row, input.kind))
      : sectionRows(library, input.section, input.kind, now),
  );
  const unknown =
    input.section === undefined ? matching(unknownRows(library, input.kind)).length : 0;
  const sort = input.sort ?? "best";
  // Without a query, the best match is the list's own order.
  const found =
    sort === "best"
      ? scored.toSorted((left, right) => left.score - right.score)
      : scored.toSorted((left, right) =>
          sort === "installs"
            ? byInstalls(left.row, right.row)
            : sort === "updated"
              ? byUpdate(left.row, right.row)
              : left.row.nameOrder - right.row.nameOrder,
        );
  return {
    items: found.slice(input.offset, input.offset + PLUGINS_PAGE_SIZE).map(({ row }) => row.item),
    total: found.length,
    ...(unknown === 0 ? {} : { unknown }),
  };
}
