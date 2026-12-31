/**
 * Claude Code's plugins, through its own commands. Its marketplace files and caches are only read;
 * the caches are not documented, so anything missing or odd in them is left out.
 */
import type { PluginPart } from "@meshrouter/contracts/plugins";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  type AccountMarketplace,
  type AgentLibrary,
  folderKey,
  isPluginName,
  longDescription,
  type PluginAgent,
  type PluginEntry,
  type PluginLocation,
  repositoryLabel,
} from "./library.ts";
import {
  agentFailed,
  agentMissing,
  type PluginAccount,
  PluginAgentError,
  agentTooOld,
  tildePath,
} from "./pluginAccounts.ts";
import {
  dependencyIds,
  folderPluginFiles,
  isRecord,
  parseJson,
  pluginOptions,
  readManifest,
  textOf,
} from "./pluginFiles.ts";

/** Also list the directory Claude Code brings itself. False leaves only marketplaces people add. */
const CLAUDE_DIRECTORY = true;

const DIRECTORY = "anthropic-plugin-directory";
const OFFICIAL = "claude-plugins-official";
const OFFICIAL_SOURCE = "anthropics/claude-plugins-official";
const toJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const LIST_BYTES = 32 * 1024 * 1024;
/** Plugins of one marketplace folder whose contents are looked at for the list. */
const MAX_FOLDERS_LOOKED_IN = 500;

interface RunInput {
  readonly timeout: Duration.Input;
  readonly maxOutputBytes?: number;
  readonly stdin?: string;
}

/**
 * One `claude plugin` command and its JSON answer. It runs in a folder of MeshRouter's own: in the
 * home folder Claude Code takes the person's settings for a project's.
 */
const runClaude = Effect.fn("Plugins.claude.run")(function* (
  account: PluginAccount,
  args: ReadonlyArray<string>,
  input: RunInput,
) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  if (account.command === undefined) return yield* agentMissing("claudeAgent");
  const cwd = path.join(stateDir, "plugins", "run");
  yield* fs.makeDirectory(cwd, { recursive: true }).pipe(Effect.ignore);
  const output = yield* runner
    .run({
      command: account.command,
      args: ["plugin", ...args, "--json"],
      cwd,
      env: account.environment,
      timeout: input.timeout,
      ...(input.maxOutputBytes === undefined ? {} : { maxOutputBytes: input.maxOutputBytes }),
      ...(input.stdin === undefined ? {} : { stdin: input.stdin }),
    })
    .pipe(
      Effect.mapError((error) =>
        error._tag === "ProcessSpawnError"
          ? agentMissing("claudeAgent")
          : error._tag === "ProcessTimeoutError"
            ? new PluginAgentError({
                state: "failed",
                message: "Claude Code took too long.",
                offline: true,
              })
            : agentFailed("claudeAgent", undefined),
      ),
    );
  // Notes for a person can come before the answer, which is then the last line.
  const last = output.stdout
    .split("\n")
    .findLast((line) => line.trim() !== "")
    ?.trim();
  const answer = parseJson(output.stdout) ?? parseJson(last);
  if (answer === undefined && /unknown (?:command|option)/i.test(output.stderr + output.stdout)) {
    return yield* agentTooOld("claudeAgent");
  }
  return { answer, ok: output.code === 0 };
});

/** The answer of a command that has to work. */
const askClaude = Effect.fnUntraced(function* (
  account: PluginAccount,
  args: ReadonlyArray<string>,
  input: RunInput,
) {
  const { answer, ok } = yield* runClaude(account, args, input);
  if (isRecord(answer) && (answer.outcome === "failed" || !ok)) {
    return yield* agentFailed("claudeAgent", textOf(answer.message)?.split("\n")[0]);
  }
  if (!ok || answer === undefined) return yield* agentFailed("claudeAgent", undefined);
  return answer;
});

const isoTime = (value: unknown) =>
  typeof value === "string"
    ? Option.getOrUndefined(Option.map(DateTime.make(value), DateTime.formatIso))
    : undefined;

const httpsUrl = (value: unknown) => {
  const text = textOf(value);
  return text !== undefined && /^https:\/\//i.test(text) && URL.canParse(text) ? text : undefined;
};

const pluginsFolder = Effect.fnUntraced(function* (account: PluginAccount) {
  const path = yield* Path.Path;
  const moved = account.environment.CLAUDE_CODE_PLUGIN_CACHE_DIR?.trim();
  return moved && path.isAbsolute(moved) ? moved : path.join(account.home, "plugins");
});

const readJsonFile = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return parseJson(yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined)));
});

/** The commit a cloned marketplace is at, from its `.git` folder. */
export const clonedCommit = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const read = (name: string) =>
    fs.readFileString(path.join(root, ".git", name)).pipe(
      Effect.map((text) => text.trim()),
      Effect.orElseSucceed(() => ""),
    );
  const head = yield* read("HEAD");
  const branch = /^ref: (refs\/[\w./-]+)$/.exec(head)?.[1];
  const commit =
    branch === undefined
      ? head
      : (yield* read(branch)) ||
        ((yield* read("packed-refs"))
          .split("\n")
          .find((line) => line.endsWith(` ${branch}`))
          ?.split(" ")[0] ??
          "");
  return /^[0-9a-f]{40,64}$/.test(commit) ? commit : undefined;
});

/** Drops the values of variables and headers, which a marketplace file may hold in plain text. */
const withoutValues = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutValues);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, one]) =>
      key === "env" || key === "headers" ? [] : [[key, withoutValues(one)] as const],
    ),
  );
};

const DECLARED_KEYS = [
  "hooks",
  "mcpServers",
  "lspServers",
  "monitors",
  "skills",
  "commands",
  "agents",
  "workflows",
  "settings",
  "experimental",
  "dependencies",
];
const FOLDER_PARTS: Readonly<Record<string, PluginPart>> = {
  ".mcp.json": "mcp",
  skills: "skills",
  "SKILL.md": "skills",
  commands: "commands",
  agents: "agents",
  hooks: "hooks",
  ".lsp.json": "lsp",
};
const DECLARED_PARTS: Readonly<Record<string, PluginPart>> = {
  mcpServers: "mcp",
  skills: "skills",
  commands: "commands",
  agents: "agents",
  hooks: "hooks",
  lspServers: "lsp",
};

const declaredParts = (declared: Readonly<Record<string, unknown>>) =>
  Object.entries(DECLARED_PARTS).flatMap(([key, part]) =>
    declared[key] === undefined ? [] : [part],
  );

/** The parts a plugin's folder has, and what its manifest adds, without reading every file. */
export const lookInFolder = Effect.fnUntraced(
  function* (root: string, folder: string, agent: PluginAgent) {
    const files = yield* folderPluginFiles(root, folder);
    const manifest = (yield* readManifest(files, agent)) ?? {};
    const { paths } = yield* files.list(["skills", "commands", "agents", "hooks"]);
    const parts = new Set(declaredParts(manifest));
    for (const file of paths) {
      const part = FOLDER_PARTS[file.split("/")[0]!];
      if (part !== undefined) parts.add(part);
    }
    return { parts: [...parts], manifest };
  },
  Effect.orElseSucceed(() => undefined),
);

interface KnownMarketplace {
  readonly name: string;
  /** The folder or file Claude Code keeps it in. */
  readonly place: string | undefined;
  /** What `marketplace add` takes for it. */
  readonly addFrom: string;
  /** Its repository's address. */
  readonly repository: string | undefined;
  readonly shown: AccountMarketplace;
}

const listMarketplaces = Effect.fnUntraced(function* (account: PluginAccount) {
  const path = yield* Path.Path;
  const answer = yield* askClaude(account, ["marketplace", "list"], {
    timeout: "30 seconds",
    maxOutputBytes: LIST_BYTES,
  });
  const known = yield* readJsonFile(
    path.join(yield* pluginsFolder(account), "known_marketplaces.json"),
  );
  const found: Array<KnownMarketplace> = [];
  for (const market of Array.isArray(answer) ? answer : []) {
    if (!isRecord(market)) continue;
    const name = textOf(market.name);
    if (name === undefined || name === DIRECTORY) continue;
    const repo = textOf(market.repo);
    const url = textOf(market.url);
    const folder = textOf(market.path);
    const local = repo === undefined && url === undefined;
    const place = textOf(market.installLocation) ?? folder;
    const ref = textOf(market.ref);
    const branch = ref === undefined ? "" : repo === undefined ? `#${ref}` : `@${ref}`;
    const addFrom = local ? (folder ?? place) : `${repo ?? url}${branch}`;
    if (addFrom === undefined) continue;
    const state = isRecord(known) && isRecord(known[name]) ? known[name] : {};
    const updatedAt = isoTime(state.lastUpdated);
    found.push({
      name,
      place,
      addFrom,
      repository: repo === undefined ? url : `https://github.com/${repo}`,
      shown: {
        name,
        source: local ? yield* tildePath(addFrom) : repositoryLabel(addFrom),
        local,
        count: 0,
        ...(updatedAt === undefined ? {} : { updatedAt }),
        canRemove: true,
      },
    });
  }
  return found;
});

/** Where a marketplace entry's files are. */
const locate = (
  source: unknown,
  market: { readonly root: string } | { readonly repository: string; readonly commit?: string },
): {
  readonly location: PluginLocation;
  readonly repository?: string;
  readonly folder: string;
  readonly commit?: string;
  readonly byCommand?: boolean;
} => {
  if (typeof source === "string") {
    const folder = folderKey(source);
    if ("root" in market) {
      return { location: { type: "folder", root: market.root, path: folder }, folder };
    }
    return {
      location: {
        type: "git",
        url: market.repository,
        ...(folder === "" ? {} : { path: folder }),
        ...(market.commit === undefined ? {} : { commit: market.commit }),
      },
      repository: market.repository,
      folder,
      ...(market.commit === undefined ? {} : { commit: market.commit }),
    };
  }
  if (!isRecord(source)) return { location: { type: "agent" }, folder: "" };
  const repo = textOf(source.repo);
  const url = repo === undefined ? textOf(source.url) : `https://github.com/${repo}`;
  const git = ["github", "url", "git", "git-subdir"].includes(String(source.source));
  if (!git || url === undefined) {
    return { location: { type: "agent" }, folder: "", byCommand: source.source === "command" };
  }
  const folder = folderKey(textOf(source.path));
  const commit = textOf(source.sha);
  const ref = textOf(source.ref);
  return {
    location: {
      type: "git",
      url,
      ...(folder === "" ? {} : { path: folder }),
      ...(ref === undefined ? {} : { ref }),
      ...(commit === undefined ? {} : { commit }),
    },
    repository: url,
    folder,
    ...(commit === undefined ? {} : { commit }),
  };
};

/** A marketplace file's entry, in the form every list shares. */
export function marketplaceEntry(
  entry: Readonly<Record<string, unknown>>,
  marketplace: string,
  market: Parameters<typeof locate>[1],
): PluginEntry | undefined {
  const name = textOf(entry.name);
  if (name === undefined || !isPluginName(name)) return undefined;
  const { byCommand, ...place } = locate(entry.source, market);
  const author = isRecord(entry.author) ? textOf(entry.author.name) : textOf(entry.author);
  const title = textOf(entry.displayName);
  const description = longDescription(textOf(entry.description));
  const homepage = httpsUrl(entry.homepage);
  const license = textOf(entry.license);
  const version = textOf(entry.version);
  const category = textOf(entry.category);
  const declares = Object.fromEntries(
    DECLARED_KEYS.flatMap((key) =>
      entry[key] === undefined ? [] : [[key, withoutValues(entry[key])] as const],
    ),
  );
  return {
    pluginId: `${name}@${marketplace}`,
    name,
    marketplace,
    ...place,
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(author === undefined ? {} : { publisher: author }),
    ...(homepage === undefined ? {} : { homepage }),
    ...(license === undefined ? {} : { license }),
    ...(version === undefined ? {} : { version }),
    ...(category === undefined ? {} : { category }),
    ...(Object.keys(declares).length === 0 ? {} : { declares }),
    ...(byCommand ? { blocked: "command" as const } : {}),
  };
}

/** The entries of a marketplace kept on this computer. */
const readMarketplaceFolder = Effect.fn("Plugins.readMarketplaceFolder")(function* (input: {
  readonly name: string;
  readonly root: string;
  readonly file: string;
  readonly repository: string | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* readJsonFile(input.file);
  if (!isRecord(file) || !Array.isArray(file.plugins)) return undefined;
  // Both agents name one folder the same way, whatever links lead to it.
  const root = yield* fs.realPath(input.root).pipe(Effect.orElseSucceed(() => input.root));
  const commit = input.repository === undefined ? undefined : yield* clonedCommit(root);
  const entries: Array<PluginEntry> = [];
  let looked = 0;
  for (const value of file.plugins) {
    const entry = isRecord(value) ? marketplaceEntry(value, input.name, { root }) : undefined;
    if (entry === undefined) continue;
    if (entry.location.type !== "folder") {
      const parts = declaredParts(entry.declares ?? {});
      entries.push(parts.length === 0 ? entry : { ...entry, parts });
      continue;
    }
    looked += 1;
    const inside =
      looked > MAX_FOLDERS_LOOKED_IN
        ? undefined
        : yield* lookInFolder(root, entry.location.path, "claudeAgent");
    // The folder says what the marketplace leaves out.
    const own = marketplaceEntry({ ...inside?.manifest, name: entry.name }, input.name, {
      root,
    });
    entries.push({
      ...own,
      ...entry,
      // Claude Code installs the version the plugin itself names, whatever the marketplace says.
      ...(own?.version === undefined ? {} : { version: own.version }),
      ...(input.repository === undefined ? {} : { repository: input.repository }),
      ...(commit === undefined ? {} : { commit }),
      ...(entry.declares === undefined ? { declares: {} } : {}),
      ...(inside === undefined
        ? {}
        : { parts: [...new Set([...inside.parts, ...declaredParts(entry.declares ?? {})])] }),
    });
  }
  return entries;
});

const marketplacePlace = Effect.fnUntraced(function* (market: KnownMarketplace) {
  const path = yield* Path.Path;
  const place = market.place;
  if (place === undefined) return undefined;
  return place.endsWith(".json")
    ? { root: path.dirname(place), file: place }
    : { root: place, file: path.join(place, ".claude-plugin", "marketplace.json") };
});

interface CatalogEntry {
  readonly facts: Partial<PluginEntry>;
  readonly marketplaceEntry: unknown;
}

const namesOf = (value: unknown) =>
  (Array.isArray(value) ? value : []).flatMap(
    (one) => textOf(isRecord(one) ? one.name : one) ?? [],
  );

/** Install counts and parts, from the file Claude Code keeps about its official marketplace. */
const readCatalog = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  const file = yield* readJsonFile(path.join(folder, "plugin-catalog-cache.json"));
  const catalog = isRecord(file) && isRecord(file.catalog) ? file.catalog : {};
  const entries = new Map<string, CatalogEntry>();
  for (const [pluginId, value] of Object.entries(
    isRecord(catalog.plugins) ? catalog.plugins : {},
  )) {
    if (!isRecord(value)) continue;
    const installs = value.unique_installs;
    const updatedAt = isoTime(value.last_updated);
    const version = textOf(value.version);
    const components = isRecord(value.components) ? value.components : undefined;
    const names = {
      hooks: namesOf(components?.hooks),
      mcpServers: namesOf(components?.mcpServers),
      lspServers: namesOf(components?.lspServers),
      skills: namesOf(components?.skills),
      commands: namesOf(components?.commands),
      agents: namesOf(components?.agents),
    };
    entries.set(pluginId, {
      facts: {
        ...(typeof installs === "number" && Number.isFinite(installs) && installs > 0
          ? { installs }
          : {}),
        ...(updatedAt === undefined ? {} : { updatedAt }),
        ...(version === undefined ? {} : { version }),
        ...(components === undefined
          ? {}
          : {
              names,
              parts: Object.entries(DECLARED_PARTS).flatMap(([key, part]) =>
                names[key as keyof typeof names].length === 0 ? [] : [part],
              ),
            }),
      },
      marketplaceEntry: value.marketplace_entry,
    });
  }
  return {
    entries,
    commit: textOf(catalog.marketplace_sha),
    installsAsOf: isoTime(catalog.installs_generated_at),
  };
});

/** The directory's shown names, publishers and dates, by the name Claude Code installs under. */
const readDirectoryFacts = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  const file = yield* readJsonFile(path.join(folder, "plugin-directory-cache-v2.json"));
  const names = isRecord(file) && isRecord(file.entryNames) ? file.entryNames : {};
  const facts = new Map<string, Partial<PluginEntry> & { readonly source: unknown }>();
  for (const listing of isRecord(file) && Array.isArray(file.listings) ? file.listings : []) {
    if (!isRecord(listing)) continue;
    const name = textOf(names[String(listing.id)]);
    if (name === undefined) continue;
    const title = textOf(listing.name);
    const description = longDescription(textOf(listing.summary));
    const publisher = isRecord(listing.publisher) ? textOf(listing.publisher.name) : undefined;
    const documentation = isRecord(listing.links)
      ? httpsUrl(listing.links.documentation)
      : undefined;
    const updatedAt = isoTime(listing.updated_time);
    const version = isRecord(listing.release) ? textOf(listing.release.version) : undefined;
    const source = isRecord(listing.source) ? listing.source.repository : undefined;
    facts.set(name, {
      ...(title === undefined ? {} : { title }),
      ...(description === undefined ? {} : { description }),
      ...(publisher === undefined ? {} : { publisher }),
      ...(documentation === undefined ? {} : { documentation }),
      ...(updatedAt === undefined ? {} : { updatedAt }),
      ...(version === undefined ? {} : { version }),
      source: isRecord(source)
        ? { source: "url", url: source.url, path: source.path, sha: source.reviewed_commit }
        : undefined,
    });
  }
  return facts;
});

/** Everything the accounts' marketplaces and Claude Code's own directory list. */
export const readClaudeLibrary = Effect.fn("Plugins.claude.library")(function* (
  accounts: ReadonlyArray<PluginAccount>,
) {
  const entries = new Map<string, PluginEntry>();
  const marketplaces: Array<{ home: string; list: Array<AccountMarketplace> }> = [];
  const folders = new Map<string, ReadonlyArray<PluginEntry> | undefined>();
  const unread = new Set<string>();
  const added = new Set<string>();
  let first: PluginAccount | undefined;
  let failure: PluginAgentError | undefined;
  for (const account of accounts) {
    const list = yield* listMarketplaces(account).pipe(
      Effect.catch((error) => {
        failure ??= error;
        return Effect.undefined;
      }),
    );
    if (list === undefined) continue;
    first ??= account;
    const shown: Array<AccountMarketplace> = [];
    for (const market of list) {
      added.add(market.name);
      const place = yield* marketplacePlace(market);
      const key = `${market.name}\n${place?.file}`;
      if (!folders.has(key)) {
        folders.set(
          key,
          place &&
            (yield* readMarketplaceFolder({
              name: market.name,
              repository: market.repository,
              ...place,
            })),
        );
      }
      const own = folders.get(key);
      if (own === undefined) unread.add(market.name);
      shown.push({ ...market.shown, count: own?.length ?? 0 });
      for (const entry of own ?? []) {
        if (!entries.has(entry.pluginId)) {
          entries.set(entry.pluginId, { ...entry, addFrom: market.addFrom });
        }
      }
    }
    marketplaces.push({ home: account.home, list: shown });
  }
  if (first === undefined) return yield* failure ?? agentMissing("claudeAgent");

  // The directory's list is also what makes Claude Code renew the files read below.
  const available = CLAUDE_DIRECTORY
    ? yield* askClaude(first, ["list", "--available"], {
        timeout: "30 seconds",
        maxOutputBytes: LIST_BYTES,
      })
    : undefined;
  const folder = yield* pluginsFolder(first);
  const catalog = yield* readCatalog(folder);
  for (const [pluginId, { facts, marketplaceEntry: value }] of catalog.entries) {
    const known = entries.get(pluginId);
    if (known !== undefined) {
      entries.set(pluginId, { ...facts, ...known, parts: known.parts ?? facts.parts ?? [] });
      continue;
    }
    if (!CLAUDE_DIRECTORY || added.has(OFFICIAL) || !pluginId.endsWith(`@${OFFICIAL}`)) continue;
    const entry = isRecord(value)
      ? marketplaceEntry(value, OFFICIAL, {
          repository: `https://github.com/${OFFICIAL_SOURCE}`,
          ...(catalog.commit === undefined ? {} : { commit: catalog.commit }),
        })
      : undefined;
    if (entry !== undefined)
      entries.set(pluginId, { ...facts, ...entry, addFrom: OFFICIAL_SOURCE });
  }
  if (isRecord(available)) {
    const facts = yield* readDirectoryFacts(folder);
    const add = (name: string, marketplace: string, listed: Readonly<Record<string, unknown>>) => {
      const directory = marketplace === DIRECTORY;
      if (!directory && !unread.has(marketplace)) return;
      const { source: known, ...more } = (directory ? facts.get(name) : undefined) ?? {
        source: undefined,
      };
      const entry = marketplaceEntry(
        { ...listed, name, source: listed.source ?? known },
        marketplace,
        { repository: "" },
      );
      if (entry === undefined || entries.has(entry.pluginId)) return;
      entries.set(entry.pluginId, {
        ...entry,
        ...more,
        ...(directory ? { directory: true } : {}),
      });
    };
    for (const listed of Array.isArray(available.available) ? available.available : []) {
      if (!isRecord(listed)) continue;
      const name = textOf(listed.name);
      const marketplace = textOf(listed.marketplaceName);
      if (name !== undefined && marketplace !== undefined) add(name, marketplace, listed);
    }
    // Claude Code leaves out what is installed already.
    for (const installed of Array.isArray(available.installed) ? available.installed : []) {
      const id = isRecord(installed) ? textOf(installed.id) : undefined;
      const [name, marketplace] = id?.split("@") ?? [];
      if (name && marketplace === DIRECTORY && facts.has(name)) add(name, marketplace, {});
    }
  }
  const library: AgentLibrary = {
    readAt: yield* Clock.currentTimeMillis,
    homes: accounts.map(({ home }) => home),
    entries: [...entries.values()],
    marketplaces,
    ...(catalog.installsAsOf === undefined ? {} : { installsAsOf: catalog.installsAsOf }),
    featured: [],
  };
  return library;
});

/** The entries this account has right now, each marketplace read when it is first asked for. */
export const currentClaudeEntries = Effect.fn("Plugins.claude.currentEntries")(function* (
  account: PluginAccount,
) {
  const markets = yield* listMarketplaces(account);
  const read = new Map<string, ReadonlyArray<PluginEntry>>();
  return Effect.fnUntraced(function* (pluginId: string) {
    const name = pluginId.slice(pluginId.lastIndexOf("@") + 1);
    const market = markets.find((one) => one.name === name);
    if (market === undefined) return { added: false as const };
    let entries = read.get(name);
    if (entries === undefined) {
      const { repository } = market;
      const place = yield* marketplacePlace(market);
      entries = (place && (yield* readMarketplaceFolder({ name, repository, ...place }))) ?? [];
      read.set(name, entries);
    }
    return { added: true as const, entry: entries.find((entry) => entry.pluginId === pluginId) };
  });
});

export interface InstalledHere {
  readonly pluginId: string;
  readonly name: string;
  readonly version?: string;
  readonly enabled: boolean;
  readonly canChange: boolean;
  readonly parts?: ReadonlyArray<PluginPart>;
  readonly asks: boolean;
  /** The plugins its own files name as needed. */
  readonly needs?: ReadonlyArray<string>;
  /** The folder it runs from. */
  readonly folder?: string;
}

export const listClaudeInstalled = Effect.fn("Plugins.claude.installed")(function* (
  account: PluginAccount,
) {
  const answer = yield* askClaude(account, ["list"], {
    timeout: "30 seconds",
    maxOutputBytes: LIST_BYTES,
  });
  const found = new Map<string, InstalledHere>();
  for (const plugin of Array.isArray(answer) ? answer : []) {
    if (!isRecord(plugin)) continue;
    const pluginId = textOf(plugin.id);
    const at = pluginId?.lastIndexOf("@") ?? -1;
    if (pluginId === undefined || at < 1) continue;
    const marketplace = pluginId.slice(at + 1);
    // Parts of Claude Code itself, and plugins that are a folder among the skills.
    if (marketplace === "builtin" || marketplace === "skills-dir") continue;
    const canChange = plugin.scope === "user" && marketplace !== "synced";
    // The person's own copy is the one this page changes.
    if (found.has(pluginId) && !canChange) continue;
    const folder = textOf(plugin.readFromFolder) ?? textOf(plugin.installPath);
    const inside =
      folder === undefined ? undefined : yield* lookInFolder(folder, "", "claudeAgent");
    const servers = isRecord(plugin.mcpServers) && Object.keys(plugin.mcpServers).length > 0;
    const parts = new Set([...(inside?.parts ?? []), ...(servers ? (["mcp"] as const) : [])]);
    const version = textOf(plugin.folderVersion) ?? textOf(plugin.version);
    found.set(pluginId, {
      pluginId,
      name: textOf(plugin.displayName) ?? pluginId.slice(0, at),
      ...(version === undefined || version === "unknown" ? {} : { version }),
      enabled: plugin.enabled === true,
      canChange,
      ...(inside === undefined && parts.size === 0 ? {} : { parts: [...parts] }),
      asks: plugin.hasUserConfig === true,
      needs: dependencyIds(inside?.manifest ?? {}, marketplace).filter((id) => id !== undefined),
      ...(folder === undefined ? {} : { folder }),
    });
  }
  return [...found.values()];
});

/** What a plugin asks for, and which of it this account has saved. No value is read. */
export const claudePluginOptions = Effect.fn("Plugins.claude.options")(function* (
  account: PluginAccount,
  pluginId: string,
) {
  const answer = yield* askClaude(account, ["configure", pluginId], { timeout: "60 seconds" });
  const shape = isRecord(answer) ? answer : {};
  return pluginOptions(shape.schema, new Set(namesOf(shape.configured)));
});

const needsSetup = (account: PluginAccount, pluginId: string) =>
  claudePluginOptions(account, pluginId).pipe(
    Effect.map((options) => options.some(({ required, saved }) => required && !saved)),
    Effect.orElseSucceed(() => false),
  );
export { needsSetup as claudeNeedsSetup };

const CHANGE = ["--scope", "user"];

export const addClaudeMarketplace = Effect.fn("Plugins.claude.addMarketplace")(function* (
  account: PluginAccount,
  source: string,
) {
  const answer = yield* askClaude(account, ["marketplace", "add", source, ...CHANGE], {
    timeout: "120 seconds",
  });
  return isRecord(answer) ? textOf(answer.marketplace) : undefined;
});

export const updateClaudeMarketplace = Effect.fn("Plugins.claude.updateMarketplace")(function* (
  account: PluginAccount,
  name: string,
) {
  yield* askClaude(account, ["marketplace", "update", name], { timeout: "120 seconds" });
});

/** Claude Code also uninstalls its plugins and forgets their saved values. */
export const removeClaudeMarketplace = Effect.fn("Plugins.claude.removeMarketplace")(function* (
  account: PluginAccount,
  name: string,
) {
  yield* askClaude(account, ["marketplace", "remove", name, ...CHANGE], { timeout: "120 seconds" });
});

export const installClaudePlugin = Effect.fn("Plugins.claude.install")(function* (
  account: PluginAccount,
  pluginId: string,
) {
  const answer = yield* askClaude(account, ["install", pluginId, ...CHANGE], {
    timeout: "300 seconds",
  });
  const unset = isRecord(answer) && Number(answer.unsetOptionCount) > 0;
  return { needsSetup: unset && (yield* needsSetup(account, pluginId)) };
});

/**
 * Brings the plugin's marketplace up to date: without this the newest version is the one its list
 * had last.
 */
export const renewClaudeMarketplace = Effect.fnUntraced(function* (
  account: PluginAccount,
  marketplace: string,
) {
  const market = (yield* listMarketplaces(account)).find(({ name }) => name === marketplace);
  if (market !== undefined && !market.shown.local) {
    yield* updateClaudeMarketplace(account, marketplace);
  }
});

/** Turns a plugin on or off, updates or removes it. Already being so is no failure. */
export const changeClaudePlugin = Effect.fn("Plugins.claude.change")(function* (
  account: PluginAccount,
  action: "enable" | "disable" | "update" | "remove",
  pluginId: string,
) {
  const command = action === "remove" ? "uninstall" : action;
  const { answer, ok } = yield* runClaude(account, [command, pluginId, ...CHANGE], {
    timeout: action === "update" ? "300 seconds" : "60 seconds",
  });
  if (ok || (isRecord(answer) && answer.alreadyInGoalState === true)) return;
  return yield* agentFailed("claudeAgent", isRecord(answer) ? textOf(answer.message) : undefined);
});

/** Saves values over stdin. Nothing Claude Code says is passed on when a value is in it. */
export const configureClaudePlugin = Effect.fn("Plugins.claude.configure")(function* (
  account: PluginAccount,
  pluginId: string,
  values: ReadonlyArray<{ readonly name: string; readonly value: string }>,
) {
  const { answer, ok } = yield* runClaude(account, ["configure", pluginId, "--values-stdin"], {
    timeout: "60 seconds",
    stdin: toJson(Object.fromEntries(values.map(({ name, value }) => [name, value]))),
  });
  if (ok) return { needsSetup: yield* needsSetup(account, pluginId) };
  const refused = isRecord(answer) && isRecord(answer.refused) ? answer.refused : {};
  const words = textOf(refused.message);
  const safe =
    words !== undefined && !values.some(({ value }) => value !== "" && words.includes(value));
  return yield* agentFailed(
    "claudeAgent",
    safe ? words : "Claude Code could not save these settings.",
  );
});
