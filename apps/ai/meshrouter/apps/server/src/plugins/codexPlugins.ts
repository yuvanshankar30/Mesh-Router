/** Codex's plugins, through its app server. Its settings file is only read, for where marketplaces are from. */
import type { PluginContents } from "@meshrouter/contracts/plugins";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as CodexSchema from "effect-codex-app-server/schema";

import * as ServerConfig from "../config.ts";
import { stopCodexAfterStartupWork, withCodexAppServerClient } from "../provider/CodexProvider.ts";
import {
  clonedCommit,
  type InstalledHere,
  lookInFolder,
  marketplaceEntry,
} from "./claudePlugins.ts";
import {
  type AccountMarketplace,
  type AgentLibrary,
  folderKey,
  isPluginName,
  longDescription,
  type PluginEntry,
  repositoryLabel,
} from "./library.ts";
import {
  agentFailed,
  agentMissing,
  agentTooOld,
  isPluginAgentError,
  type PluginAccount,
  PluginAgentError,
  tildePath,
} from "./pluginAccounts.ts";
import { httpsRepository, isInside, isRecord, parseJson, textOf } from "./pluginFiles.ts";

const LIST_TIMEOUT = "30 seconds";
const CHANGE_TIMEOUT = "60 seconds";
const MARKETPLACE_TIMEOUT = "120 seconds";
const INSTALL_TIMEOUT = "300 seconds";
const METHOD_NOT_FOUND = -32601;

type Codex = Effect.Success<ReturnType<typeof withCodexAppServerClient>>["client"];
type Summary = CodexSchema.V2PluginSummary;
type Market = CodexSchema.V2PluginMarketplaceEntry;

/**
 * One app server for one question or change. Codex goes on with git work of its own after it has
 * answered; that work ends in `within`, the service's scope, without the answer waiting for it.
 */
const withCodex = Effect.fn("Plugins.codex.run")(function* <
  A,
  E extends { readonly _tag: string },
  R,
>(
  account: PluginAccount,
  within: Scope.Scope,
  timeout: Duration.Input,
  use: (codex: Codex) => Effect.Effect<A, E, R>,
) {
  return yield* Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    if (account.command === undefined) return yield* agentMissing("codex");
    const cwd = path.join(stateDir, "plugins", "run");
    yield* fs.makeDirectory(cwd, { recursive: true }).pipe(Effect.ignore);
    const processScope = yield* Scope.fork(within);
    let pid: number | undefined;
    yield* Effect.addFinalizer(() =>
      pid === undefined
        ? Scope.close(processScope, Exit.void)
        : stopCodexAfterStartupWork(pid, processScope).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Effect.forkIn(within),
            Effect.asVoid,
          ),
    );
    const opened = yield* withCodexAppServerClient({
      binaryPath: account.command,
      homePath: account.home,
      launchArgs: account.launchArgs,
      cwd,
      environment: account.environment,
    }).pipe(Scope.provide(processScope));
    pid = opened.pid;
    return yield* use(opened.client);
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () =>
        Effect.fail(
          new PluginAgentError({ state: "failed", message: "Codex took too long.", offline: true }),
        ),
    }),
    Effect.mapError((error): PluginAgentError => {
      if (isPluginAgentError(error)) return error;
      if (error._tag === "CodexAppServerSpawnError") return agentMissing("codex");
      if (error._tag !== "CodexAppServerRequestError") return agentFailed("codex", undefined);
      const { code, errorMessage } = error as unknown as {
        readonly code: number;
        readonly errorMessage: string;
      };
      return code === METHOD_NOT_FOUND ? agentTooOld("codex") : agentFailed("codex", errorMessage);
    }),
  );
});

const httpsOnly = (value: string | null | undefined) =>
  value && /^https:\/\//i.test(value) && URL.canParse(value) ? value : undefined;

interface AddedMarketplace {
  readonly source: string;
  readonly local: boolean;
  readonly ref: string | undefined;
}

/** The marketplaces somebody added, from Codex's settings: its lists don't say where one is from. */
const addedMarketplaces = Effect.fnUntraced(function* (account: PluginAccount) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(path.join(account.home, "config.toml"))
    .pipe(Effect.orElseSucceed(() => ""));
  const { parse } = yield* Effect.promise(() => import("smol-toml"));
  const config = yield* Effect.try({
    try: () => parse(text) as unknown,
    catch: () => agentFailed("codex", undefined),
  }).pipe(Effect.orElseSucceed(() => undefined));
  const found = new Map<string, AddedMarketplace>();
  const tables = isRecord(config) && isRecord(config.marketplaces) ? config.marketplaces : {};
  for (const [name, table] of Object.entries(tables)) {
    const source = isRecord(table) ? textOf(table.source) : undefined;
    if (!isRecord(table) || source === undefined) continue;
    found.set(name, { source, local: table.source_type === "local", ref: textOf(table.ref) });
  }
  return found;
});

const gitAddress = (source: string) =>
  /^[\w.-]+\/[\w.-]+$/.test(source) ? `https://github.com/${source}` : httpsRepository(source);

/** The marketplace's folder and what its file says of each plugin. */
const readMarketplace = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const above = path.dirname(path.dirname(file));
  const root = file.endsWith(path.join(".agents", "plugins", "marketplace.json"))
    ? path.dirname(above)
    : above;
  const parsed = parseJson(
    yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined)),
  );
  const written = new Map<string, Readonly<Record<string, unknown>>>();
  for (const entry of isRecord(parsed) && Array.isArray(parsed.plugins) ? parsed.plugins : []) {
    if (isRecord(entry) && typeof entry.name === "string") written.set(entry.name, entry);
  }
  return { root: yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => root)), written };
});

const codexEntry = Effect.fnUntraced(function* (
  market: Market,
  summary: Summary,
  place: Effect.Success<ReturnType<typeof readMarketplace>> | undefined,
  added: AddedMarketplace | undefined,
  commit: string | undefined,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { source } = summary;
  let location: PluginEntry["location"] = { type: "agent" };
  let parts: PluginEntry["parts"];
  let folder = "";
  let repository: string | undefined;
  let manifest: Readonly<Record<string, unknown>> = {};
  if (source.type === "local" && place !== undefined) {
    const real = yield* fs.realPath(source.path).pipe(Effect.orElseSucceed(() => source.path));
    if (isInside(path, place.root, real)) {
      folder = path.relative(place.root, real).split(path.sep).join("/");
      location = { type: "folder", root: place.root, path: folder };
      const inside = yield* lookInFolder(place.root, folder, "codex");
      parts = inside?.parts;
      manifest = inside?.manifest ?? {};
      if (added !== undefined && !added.local) repository = gitAddress(added.source);
    }
  } else if (source.type === "git") {
    folder = folderKey(source.path ?? undefined);
    repository = gitAddress(source.url);
    location = {
      type: "git",
      url: repository,
      ...(folder === "" ? {} : { path: folder }),
      ...(source.refName ? { ref: source.refName } : {}),
      ...(source.sha ? { commit: source.sha } : {}),
    };
  }
  // What a person reads, in the order Codex itself prefers it.
  const shown = summary.interface;
  const own = marketplaceEntry({ ...manifest, name: summary.name }, market.name, {
    repository: "",
  });
  const written = marketplaceEntry(
    { ...place?.written.get(summary.name), name: summary.name },
    market.name,
    { repository: "" },
  );
  const title = textOf(shown?.displayName) ?? written?.title ?? own?.title;
  const description =
    longDescription(textOf(shown?.longDescription) ?? textOf(shown?.shortDescription)) ??
    written?.description ??
    own?.description;
  const publisher = textOf(shown?.developerName) ?? written?.publisher ?? own?.publisher;
  const homepage = httpsOnly(shown?.websiteUrl) ?? written?.homepage ?? own?.homepage;
  const privacy = httpsOnly(shown?.privacyPolicyUrl);
  const license = written?.license ?? own?.license;
  const category = textOf(shown?.category) ?? written?.category;
  const version = textOf(summary.version) ?? own?.version ?? written?.version;
  const at = source.type === "git" ? (source.sha ?? undefined) : commit;
  const blocked =
    summary.installPolicy === "NOT_AVAILABLE" || summary.availability === "DISABLED_BY_ADMIN";
  const entry: PluginEntry = {
    pluginId: summary.id,
    name: summary.name,
    marketplace: market.name,
    folder,
    location,
    ...(title === undefined || title === summary.name ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(publisher === undefined ? {} : { publisher }),
    ...(repository === undefined ? {} : { repository }),
    ...(homepage === undefined ? {} : { homepage }),
    ...(privacy === undefined ? {} : { privacy }),
    ...(license === undefined ? {} : { license }),
    ...(category === undefined ? {} : { category }),
    ...(version === undefined ? {} : { version }),
    ...(at === undefined ? {} : { commit: at }),
    ...(parts === undefined ? {} : { parts }),
    ...(blocked ? { blocked: "policy" as const } : {}),
    ...(added === undefined
      ? {}
      : { addFrom: added.ref ? `${added.source}#${added.ref}` : added.source }),
    ...(shown?.logo ? { logo: shown.logo } : {}),
    ...(market.path ? { marketplaceFile: market.path } : {}),
  };
  return entry;
});

/** What Codex's marketplaces list, for every account. */
export const readCodexLibrary = Effect.fn("Plugins.codex.library")(function* (
  accounts: ReadonlyArray<PluginAccount>,
  within: Scope.Scope,
) {
  const entries = new Map<string, PluginEntry>();
  const marketplaces: Array<{ home: string; list: Array<AccountMarketplace> }> = [];
  const featured = new Set<string>();
  let failure: PluginAgentError | undefined;
  for (const account of accounts) {
    const listed = yield* withCodex(account, within, LIST_TIMEOUT, (codex) =>
      codex.request("plugin/list", {}),
    ).pipe(
      Effect.catch((error) => {
        failure ??= error;
        return Effect.undefined;
      }),
    );
    if (listed === undefined) continue;
    const added = yield* addedMarketplaces(account);
    const shown: Array<AccountMarketplace> = [];
    for (const market of listed.marketplaces) {
      const from = added.get(market.name);
      const place = market.path ? yield* readMarketplace(market.path) : undefined;
      const commit =
        place === undefined || from === undefined || from.local
          ? undefined
          : yield* clonedCommit(place.root);
      for (const summary of market.plugins) {
        // No change could name it.
        if (entries.has(summary.id) || !isPluginName(summary.name)) continue;
        entries.set(summary.id, yield* codexEntry(market, summary, place, from, commit));
      }
      shown.push({
        name: market.name,
        source:
          from === undefined
            ? (textOf(market.interface?.displayName) ?? market.name)
            : from.local
              ? yield* tildePath(from.source)
              : repositoryLabel(from.source),
        local: from?.local ?? false,
        count: market.plugins.length,
        canRemove: from !== undefined,
      });
    }
    for (const id of listed.featuredPluginIds ?? []) featured.add(id);
    marketplaces.push({ home: account.home, list: shown });
  }
  if (marketplaces.length === 0) return yield* failure ?? agentMissing("codex");
  const library: AgentLibrary = {
    readAt: yield* Clock.currentTimeMillis,
    homes: accounts.map(({ home }) => home),
    entries: [...entries.values()],
    marketplaces,
    featured: [...featured],
  };
  return library;
});

const marketplaceParams = (entry: PluginEntry) => ({
  pluginName: entry.name,
  ...(entry.marketplaceFile === undefined
    ? { remoteMarketplaceName: entry.marketplace }
    : { marketplacePath: entry.marketplaceFile }),
});

/** What Codex says a plugin has, for one whose files only Codex can fetch. */
export const readCodexContents = Effect.fn("Plugins.codex.contents")(function* (
  account: PluginAccount,
  within: Scope.Scope,
  entry: PluginEntry,
) {
  const { plugin } = yield* withCodex(account, within, CHANGE_TIMEOUT, (codex) =>
    codex.request("plugin/read", marketplaceParams(entry)),
  );
  const contents: PluginContents = {
    complete: false,
    hooks: plugin.hooks.map(({ eventName }) => ({ event: eventName })),
    mcpServers: [
      ...plugin.mcpServers.map((name) => ({ name })),
      // A connected app is a remote server Codex signs in to.
      ...plugin.apps.map(({ name }) => ({ name, local: false })),
    ],
    lspServers: [],
    programs: [],
    skills: plugin.skills.map(({ name, description }) =>
      description.trim() === "" ? { name } : { name, description: description.trim() },
    ),
    commands: [],
    agents: [],
    options: [],
  };
  return contents;
});

const installedPlugins = (codex: Codex) =>
  codex
    .request("plugin/installed", {})
    .pipe(
      Effect.map(({ marketplaces }) =>
        marketplaces.flatMap((market) =>
          market.plugins
            .filter(({ installed }) => installed)
            .map((summary) => ({ market, summary })),
        ),
      ),
    );

export const listCodexInstalled = Effect.fn("Plugins.codex.installed")(function* (
  account: PluginAccount,
  within: Scope.Scope,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const plugins = yield* withCodex(account, within, LIST_TIMEOUT, installedPlugins);
  const found = new Map<string, InstalledHere>();
  for (const { market, summary } of plugins) {
    if (found.has(summary.id)) continue;
    const inside =
      summary.source.type === "local"
        ? yield* lookInFolder(summary.source.path, "", "codex")
        : undefined;
    const version = textOf(summary.localVersion) ?? textOf(summary.version);
    // Its answers name the marketplace's folder, and it runs its own copy.
    const cache = path.join(account.home, "plugins", "cache", market.name, summary.name);
    const copy = version === undefined ? undefined : path.join(cache, version);
    found.set(summary.id, {
      pluginId: summary.id,
      name: textOf(summary.interface?.displayName) ?? summary.name,
      ...(version === undefined ? {} : { version }),
      enabled: summary.enabled,
      canChange:
        summary.availability !== "DISABLED_BY_ADMIN" &&
        !(
          summary.installPolicy === "INSTALLED_BY_DEFAULT" &&
          summary.installPolicySource === "WORKSPACE_SETTING"
        ),
      ...(inside === undefined ? {} : { parts: inside.parts }),
      asks: false,
      ...(copy !== undefined && (yield* fs.exists(copy).pipe(Effect.orElseSucceed(() => false)))
        ? { folder: copy }
        : {}),
    });
  }
  return [...found.values()];
});

const setEnabled = (codex: Codex, pluginId: string, value: boolean) =>
  codex.request("config/value/write", {
    keyPath: `plugins.${JSON.stringify(pluginId)}.enabled`,
    value,
    mergeStrategy: "upsert",
  });

const install = (codex: Codex, entry: PluginEntry) =>
  codex.request("plugin/install", marketplaceParams(entry)).pipe(
    Effect.map(({ appsNeedingAuth }) => ({
      connect: appsNeedingAuth.map(({ name, installUrl }) => {
        const url = httpsOnly(installUrl);
        return url === undefined ? { name } : { name, url };
      }),
    })),
  );

export const installCodexPlugin = Effect.fn("Plugins.codex.install")(function* (
  account: PluginAccount,
  within: Scope.Scope,
  entry: PluginEntry,
) {
  return yield* withCodex(account, within, INSTALL_TIMEOUT, (codex) => install(codex, entry));
});

/** Brings a git marketplace up to date. One in a folder is always what the folder holds. */
const upgrade = Effect.fnUntraced(function* (codex: Codex, marketplaceName: string) {
  const { errors } = yield* codex.request("marketplace/upgrade", { marketplaceName });
  if (errors[0] !== undefined) return yield* agentFailed("codex", errors[0].message);
});

export const changeCodexPlugin = Effect.fn("Plugins.codex.change")(function* (
  account: PluginAccount,
  within: Scope.Scope,
  action: "enable" | "disable" | "update" | "remove",
  pluginId: string,
) {
  return yield* withCodex(
    account,
    within,
    action === "update" ? INSTALL_TIMEOUT : CHANGE_TIMEOUT,
    Effect.fnUntraced(function* (codex) {
      switch (action) {
        case "enable":
        case "disable":
          yield* setEnabled(codex, pluginId, action === "enable");
          return { connect: [] };
        case "remove":
          yield* codex.request("plugin/uninstall", { pluginId });
          return { connect: [] };
        case "update": {
          const had = (yield* installedPlugins(codex)).find(
            ({ summary }) => summary.id === pluginId,
          );
          if (had === undefined) {
            return yield* agentFailed("codex", "This plugin is not installed any more.");
          }
          const done = yield* install(codex, {
            pluginId,
            name: had.summary.name,
            marketplace: had.market.name,
            folder: "",
            location: { type: "agent" },
            ...(had.market.path ? { marketplaceFile: had.market.path } : {}),
          });
          // Installing turns it on again.
          if (!had.summary.enabled) yield* setEnabled(codex, pluginId, false);
          return done;
        }
      }
    }),
  );
});

/** `source` may end in `#branch`. */
export const addCodexMarketplace = Effect.fn("Plugins.codex.addMarketplace")(function* (
  account: PluginAccount,
  within: Scope.Scope,
  source: string,
) {
  const [, address, refName] = /^(.*?)(?:#([^#]+))?$/.exec(source) ?? [];
  const { marketplaceName } = yield* withCodex(account, within, MARKETPLACE_TIMEOUT, (codex) =>
    codex.request("marketplace/add", {
      source: address ?? source,
      ...(refName === undefined ? {} : { refName }),
    }),
  );
  return marketplaceName;
});

/** As `updateCodexMarketplace`, for one that may be Codex's own. */
export const renewCodexMarketplace = Effect.fnUntraced(function* (
  account: PluginAccount,
  within: Scope.Scope,
  name: string,
) {
  const from = (yield* addedMarketplaces(account)).get(name);
  if (from === undefined || from.local) return;
  yield* withCodex(account, within, INSTALL_TIMEOUT, (codex) => upgrade(codex, name));
});

export const updateCodexMarketplace = Effect.fn("Plugins.codex.updateMarketplace")(function* (
  account: PluginAccount,
  within: Scope.Scope,
  name: string,
) {
  if ((yield* addedMarketplaces(account)).get(name)?.local) return;
  yield* withCodex(account, within, MARKETPLACE_TIMEOUT, (codex) => upgrade(codex, name));
});

/** Codex would leave its plugins behind, without a marketplace to update them from. */
export const removeCodexMarketplace = Effect.fn("Plugins.codex.removeMarketplace")(function* (
  account: PluginAccount,
  within: Scope.Scope,
  name: string,
) {
  yield* withCodex(
    account,
    within,
    MARKETPLACE_TIMEOUT,
    Effect.fnUntraced(function* (codex) {
      for (const { market, summary } of yield* installedPlugins(codex)) {
        if (market.name !== name) continue;
        yield* codex.request("plugin/uninstall", { pluginId: summary.id });
      }
      yield* codex.request("marketplace/remove", { marketplaceName: name });
    }),
  );
});
