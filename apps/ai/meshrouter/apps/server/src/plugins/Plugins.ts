/**
 * The Plugins page of this computer: one library from what its agents list and the open MCP
 * registry, what is installed, and the changes to it.
 */
import {
  type InstalledPlugin,
  type PluginContents,
  type PluginDetail,
  type PluginMarketplace,
  type PluginPart,
  type PluginsChange,
  type PluginsChangeResult,
  PluginsError,
  type PluginsIcons,
  type PluginsIconsInput,
  type PluginsInspectInput,
  type PluginsInstalled,
  type PluginsItemInput,
  type PluginsOptions,
  type PluginsOptionsInput,
  type PluginsOverview,
  type PluginsOverviewInput,
  type PluginsRegistrySearchInput,
  type PluginsRegistrySearchResult,
  type PluginsSearchInput,
  type PluginsSearchResult,
  type PluginsSkillCheck,
  type PluginsSkillCheckInput,
  type PluginTarget,
} from "@meshrouter/contracts/plugins";
import {
  ProviderDriverKind,
  type ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import { compareSemverVersions, parseSemver } from "@meshrouter/shared/semver";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as FileSystem from "effect/FileSystem";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type * as ServerConfig from "../config.ts";
import type * as ProcessRunner from "../processRunner.ts";
import type * as CodexInstallation from "../provider/CodexInstallation.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { checkPluginId, listInstalled, marketplaceSource, runAgentChange } from "./changes.ts";
import {
  claudeNeedsSetup,
  claudePluginOptions,
  type InstalledHere,
  readClaudeLibrary,
} from "./claudePlugins.ts";
import { readCodexContents, readCodexLibrary } from "./codexPlugins.ts";
import {
  type LibraryRow,
  libraryOverview,
  type PluginEntry,
  repositoryLabel,
  searchLibrary,
} from "./library.ts";
import { type CurrentLibrary, makeLibraryStore } from "./libraryStore.ts";
import {
  makeMcpRegistry,
  registryAddress,
  registryItem,
  registryMcpServer,
} from "./mcpRegistry.ts";
import {
  addSkill,
  checkSkill,
  listSkills,
  removeSkill,
  sharedSkillReaders,
  skillPlaces,
} from "./ownSkills.ts";
import { type PluginAccount, pluginAccounts, toPluginsError } from "./pluginAccounts.ts";
import { dependencyIds, folderPluginFiles, readPluginContents } from "./pluginFiles.ts";
import { layerIconFetches, makePluginIcons } from "./pluginIcons.ts";
import { makePluginLooks } from "./pluginLook.ts";

const INSTALLED_KEPT_MS = 30_000;
const RELEASE_AFTER_MS = 15 * 60_000;
const REGISTRY_ID = "mcp:";

export class Plugins extends Context.Service<
  Plugins,
  {
    readonly overview: (
      input: PluginsOverviewInput,
    ) => Effect.Effect<PluginsOverview, PluginsError>;
    readonly search: (
      input: PluginsSearchInput,
    ) => Effect.Effect<PluginsSearchResult, PluginsError>;
    readonly registrySearch: (
      input: PluginsRegistrySearchInput,
    ) => Effect.Effect<PluginsRegistrySearchResult, PluginsError>;
    /** Says nothing about this computer's folders: every signed-in client may read it. */
    readonly detail: (input: PluginsItemInput) => Effect.Effect<PluginDetail, PluginsError>;
    readonly icons: (input: PluginsIconsInput) => Effect.Effect<PluginsIcons, PluginsError>;
    readonly refresh: Effect.Effect<void, PluginsError>;
    readonly installed: Effect.Effect<PluginsInstalled, PluginsError>;
    readonly inspect: (input: PluginsInspectInput) => Effect.Effect<PluginContents, PluginsError>;
    readonly options: (input: PluginsOptionsInput) => Effect.Effect<PluginsOptions, PluginsError>;
    readonly skillCheck: (
      input: PluginsSkillCheckInput,
    ) => Effect.Effect<PluginsSkillCheck, PluginsError>;
    /** Finishes even when the client that asked goes away. */
    readonly change: (input: PluginsChange) => Effect.Effect<PluginsChangeResult, PluginsError>;
  }
>()("meshrouter/plugins/Plugins") {}

const notFound = () =>
  new PluginsError({
    reason: "not-found",
    message: "This plugin is not in the library any more.",
  });

const mainEntry = ({ entries }: LibraryRow) => (entries.claudeAgent ?? entries.codex)!;

const isNewer = (candidate: string | undefined, current: string | undefined) =>
  candidate !== undefined &&
  current !== undefined &&
  candidate !== current &&
  (parseSemver(candidate) !== null && parseSemver(current) !== null
    ? compareSemverVersions(candidate, current) > 0
    : true);

/** What a list says a plugin has, without what any of it runs. */
const namedContents = ({ names }: PluginEntry): PluginContents | null => {
  if (names === undefined) return null;
  const named = (list: ReadonlyArray<string> | undefined) => (list ?? []).map((name) => ({ name }));
  return {
    complete: false,
    hooks: (names.hooks ?? []).map((event) => ({ event })),
    mcpServers: named(names.mcpServers),
    lspServers: named(names.lspServers),
    programs: [],
    skills: named(names.skills),
    commands: named(names.commands),
    agents: named(names.agents),
    options: [],
  };
};

const contentsParts = (contents: PluginContents): ReadonlyArray<PluginPart> => {
  const lists = {
    mcp: contents.mcpServers,
    skills: contents.skills,
    commands: contents.commands,
    agents: contents.agents,
    hooks: contents.hooks,
    lsp: contents.lspServers,
  };
  return (Object.keys(lists) as Array<keyof typeof lists>).filter((part) => lists[part].length > 0);
};

/** The page of a plugin's files. Only https addresses become links. */
const sourceLink = (entry: PluginEntry) => {
  if (entry.repository === undefined || !/^https:\/\//i.test(entry.repository)) return undefined;
  const label = repositoryLabel(entry.repository);
  const github = /^https:\/\/(?:www\.)?github\.com\//i.test(entry.repository);
  if (!github || !/^[\w.-]+\/[\w.-]+$/.test(label)) return entry.repository;
  const folder = entry.folder.split("/").map(encodeURIComponent).join("/");
  return entry.commit === undefined
    ? `https://github.com/${label}`
    : `https://github.com/${label}/tree/${entry.commit}${folder === "" ? "" : `/${folder}`}`;
};

/** What reading and running the agents needs. */
type AgentServices =
  | ChildProcessSpawner.ChildProcessSpawner
  | CodexInstallation.CodexInstallation
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | Path.Path
  | ProcessRunner.ProcessRunner
  | ServerConfig.ServerConfig;

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const scope = yield* Effect.scope;
  // Requests bring no services of their own.
  const context = yield* Effect.context<AgentServices>();
  const provided = <A, E>(effect: Effect.Effect<A, E, AgentServices>): Effect.Effect<A, E> =>
    Effect.provideContext(effect, context);

  const settings = settingsService.getSettings.pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Could not read the settings for the plugins page", { cause }),
    ),
    Effect.mapError(
      () =>
        new PluginsError({
          reason: "failed",
          message: "This computer's settings could not be read.",
        }),
    ),
  );
  const accounts = settings.pipe(Effect.flatMap(pluginAccounts), provided);
  const store = yield* makeLibraryStore({
    scope,
    accounts,
    read: (agent, own) =>
      provided(agent === "claudeAgent" ? readClaudeLibrary(own) : readCodexLibrary(own, scope)),
  });
  const registry = yield* makeMcpRegistry(scope);
  const pluginIcons = yield* makePluginIcons(scope).pipe(
    Effect.provide(yield* Layer.build(layerIconFetches)),
  );

  // ── Memory ─────────────────────────────────────────────────────────

  let installedKept: { readonly at: number; readonly value: InstalledState } | undefined;
  const looks = makePluginLooks();
  let lastUsedAt = 0;
  let releasing = false;
  /** Lets go of everything a quarter of an hour after the page was last used. */
  const used = Effect.gen(function* () {
    lastUsedAt = yield* Clock.currentTimeMillis;
    if (releasing) return;
    releasing = true;
    yield* Effect.gen(function* () {
      for (;;) {
        const left = lastUsedAt + RELEASE_AFTER_MS - (yield* Clock.currentTimeMillis);
        if (left <= 0) break;
        yield* Effect.sleep(left);
      }
      releasing = false;
      installedKept = undefined;
      yield* Effect.all([store.release, registry.release, pluginIcons.release, looks.release], {
        discard: true,
      });
    }).pipe(Effect.forkIn(scope));
  });
  const request = <A, E>(effect: Effect.Effect<A, E, AgentServices>): Effect.Effect<A, E> =>
    used.pipe(Effect.andThen(provided(effect)));

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  // ── Inside a plugin ────────────────────────────────────────────────

  /** Another plugin of the library, by Claude Code's own name for it. */
  const listedAs = (library: CurrentLibrary["library"]) => (pluginId: string) =>
    Effect.succeed(library.byPluginId.claudeAgent.get(pluginId)?.entries.claudeAgent);
  const keptContents = Effect.fnUntraced(function* (
    row: LibraryRow,
    library: CurrentLibrary["library"],
  ) {
    return (yield* looks
      .kept(row.entries, listedAs(library))
      .pipe(Effect.orElseSucceed(() => undefined)))?.contents;
  });

  const readContents = Effect.fnUntraced(function* (
    row: LibraryRow,
    library: CurrentLibrary["library"],
  ) {
    const look = yield* looks.look(row.entries, listedAs(library));
    if (look !== undefined) return look.contents;
    const entry = mainEntry(row);
    const account = (yield* accounts).find(({ agent }) => agent === "codex");
    if (row.entries.codex !== undefined && account !== undefined) {
      return yield* readCodexContents(account, scope, row.entries.codex).pipe(
        Effect.mapError(toPluginsError),
      );
    }
    return (
      namedContents(entry) ??
      (yield* new PluginsError({
        reason: "failed",
        message: "Its files can only be read once it is installed.",
      }))
    );
  });

  /** The copy an account runs now, to compare a newer one with. */
  const readInstalledCopy = Effect.fnUntraced(function* (
    row: LibraryRow,
    installedOn: ProviderInstanceId,
  ) {
    const account = (yield* accounts).find(({ id }) => id === installedOn);
    const entry = account && row.entries[account.agent];
    if (account === undefined || entry === undefined) return yield* notFound();
    const list: ReadonlyArray<InstalledHere> = yield* listInstalled(account, scope).pipe(
      Effect.mapError(toPluginsError),
    );
    const folder = list.find(({ pluginId }) => pluginId === entry.pluginId)?.folder;
    if (folder === undefined) return yield* notFound();
    const { agent } = account;
    const { marketplace, declares } = entry;
    const files = yield* folderPluginFiles(folder, "");
    const { contents } = yield* readPluginContents(files, { agent, marketplace, declares });
    return contents satisfies PluginContents;
  });

  const inspect = Effect.fn("Plugins.inspect")(function* ({
    id,
    installedOn,
  }: PluginsInspectInput) {
    const { library } = yield* store.current;
    const row = library.byId.get(id);
    if (row === undefined) return yield* notFound();
    if (installedOn !== undefined) return yield* readInstalledCopy(row, installedOn);
    const contents: PluginContents = yield* readContents(row, library);
    if (row.item.parts === undefined) yield* store.saw(id, contentsParts(contents));
    return contents;
  }, request);

  const registryDetail = Effect.fnUntraced(function* (name: string) {
    const server = yield* registry.read(name);
    const taken = new Set(Object.keys((yield* settings).mcpServers));
    const source = server.repository;
    const detail: PluginDetail = {
      item: registryItem(server),
      ...(server.description === undefined ? {} : { description: server.description }),
      ...(server.version === undefined ? {} : { version: server.version }),
      links: {
        ...(source === undefined ? {} : { source }),
        ...(server.homepage === undefined ? {} : { homepage: server.homepage }),
      },
      targets: [],
      contents: null,
      mcp: registryMcpServer(server, taken),
    };
    return detail;
  });

  const detail = Effect.fn("Plugins.detail")(function* ({ id }: PluginsItemInput) {
    if (id.startsWith(REGISTRY_ID)) return yield* registryDetail(id.slice(REGISTRY_ID.length));
    const { library, libraries } = yield* store.current;
    const row = library.byId.get(id);
    if (row === undefined) return yield* notFound();
    const entry = mainEntry(row);
    const other = row.entries.claudeAgent === undefined ? undefined : row.entries.codex;
    const either = <Key extends keyof PluginEntry>(key: Key) => entry[key] ?? other?.[key];
    const targets = (yield* accounts).flatMap((account) => {
      const own = row.entries[account.agent];
      if (own === undefined) return [];
      const added = libraries[account.agent]?.marketplaces
        .find(({ home }) => home === account.home)
        ?.list.some(({ name }) => name === own.marketplace);
      const local = own.addFrom !== undefined && /^(?:[/~\\]|[A-Za-z]:)/.test(own.addFrom);
      return [
        {
          targetId: account.id,
          ...(own.addFrom === undefined || added === true
            ? {}
            : { addsMarketplace: local ? own.marketplace : repositoryLabel(own.addFrom) }),
          ...(own.blocked === undefined ? {} : { blocked: own.blocked }),
        },
      ];
    });
    const description = either("description");
    const version = either("version");
    const license = either("license");
    const links = {
      source: sourceLink(entry),
      homepage: either("homepage"),
      documentation: either("documentation"),
      privacy: either("privacy"),
    };
    const result: PluginDetail = {
      item: row.item,
      ...(description === undefined ? {} : { description }),
      ...(version === undefined ? {} : { version }),
      ...(entry.commit === undefined ? {} : { commit: entry.commit }),
      ...(license === undefined ? {} : { license }),
      links: Object.fromEntries(
        Object.entries(links).filter(([, link]) => link !== undefined),
      ) as PluginDetail["links"],
      targets,
      // What a folder on this computer holds is for those who may inspect it.
      contents: (yield* keptContents(row, library)) ?? namedContents(entry),
    };
    return result;
  }, request);

  // ── What is installed ──────────────────────────────────────────────

  type InstalledState = Pick<PluginsInstalled, "targets" | "plugins" | "skillPlaces" | "skills">;

  const readAccount = Effect.fnUntraced(function* (
    account: PluginAccount,
    { library }: CurrentLibrary,
  ) {
    const shown = {
      id: account.id,
      driver: ProviderDriverKind.make(account.agent),
      name: account.name,
      alsoFor: account.others.map(({ name }) => name),
    };
    const found = yield* listInstalled(account, scope).pipe(
      Effect.map((plugins) => ({ plugins })),
      Effect.catch((error) => Effect.succeed({ error })),
    );
    if ("error" in found) {
      const { state, message } = found.error;
      const target: PluginTarget = { ...shown, state, message };
      return { target, plugins: [] };
    }
    const listed = library.byPluginId[account.agent];
    const here = new Map(found.plugins.map((plugin) => [plugin.pluginId, plugin]));
    /** The plugins here that this one needs, and those they need. */
    const usedBy = (pluginId: string) => {
      const used = new Set([pluginId]);
      for (const id of used) {
        const plugin = here.get(id);
        const marketplace = id.slice(id.lastIndexOf("@") + 1);
        const declared = listed.get(id)?.entries[account.agent]?.declares ?? {};
        for (const needed of [...(plugin?.needs ?? []), ...dependencyIds(declared, marketplace)]) {
          if (needed !== undefined && here.has(needed)) used.add(needed);
        }
      }
      used.delete(pluginId);
      return [...used].map((id) => listed.get(id)?.item.name ?? here.get(id)!.name);
    };
    const plugins = yield* Effect.forEach(
      found.plugins,
      Effect.fnUntraced(function* (plugin) {
        const row = listed.get(plugin.pluginId);
        const uses = account.agent === "claudeAgent" ? usedBy(plugin.pluginId) : [];
        const entry = row?.entries[account.agent];
        const marketplace = plugin.pluginId.slice(plugin.pluginId.lastIndexOf("@") + 1);
        const parts = plugin.parts ?? row?.item.parts;
        const item = row?.item;
        const installed: InstalledPlugin = {
          targetId: account.id,
          pluginId: plugin.pluginId,
          ...(item === undefined ? {} : { itemId: item.id }),
          name: item?.name ?? plugin.name,
          ...(item?.description === undefined ? {} : { description: item.description }),
          ...(item?.publisher === undefined ? {} : { publisher: item.publisher }),
          ...(item?.repository === undefined ? {} : { repository: item.repository }),
          marketplace,
          ...(plugin.version === undefined ? {} : { version: plugin.version }),
          ...(isNewer(entry?.version, plugin.version) ? { newVersion: entry!.version! } : {}),
          ...(parts === undefined ? {} : { parts }),
          enabled: plugin.enabled,
          canChange: plugin.canChange,
          hasSettings: plugin.asks,
          ...(uses.length === 0 ? {} : { uses }),
          needsSetup: plugin.asks && (yield* claudeNeedsSetup(account, plugin.pluginId)),
        };
        return installed;
      }),
      { concurrency: 3 },
    );
    const target: PluginTarget = { ...shown, state: "ready" };
    return { target, plugins };
  });

  const readInstalled = Effect.fnUntraced(function* () {
    const own = yield* accounts;
    const library = yield* store.current;
    const read = yield* Effect.forEach(own, (account) => readAccount(account, library), {
      concurrency: 2,
    });
    const places = yield* skillPlaces(yield* settings, own);
    const state: InstalledState = {
      targets: read.map(({ target }) => target),
      plugins: read.flatMap(({ plugins }) => plugins),
      skillPlaces: places,
      skills: yield* listSkills(places),
    };
    return state;
  });
  const reading = yield* Semaphore.make(1);
  /** Changes made so far: a reading that began before one is not kept. */
  let changesMade = 0;
  const installedNow = reading.withPermits(1)(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (installedKept !== undefined && now - installedKept.at < INSTALLED_KEPT_MS) {
        return installedKept.value;
      }
      const before = changesMade;
      const value = yield* readInstalled();
      if (before === changesMade) {
        installedKept = { at: yield* Clock.currentTimeMillis, value };
      }
      return value;
    }),
  );

  const marketplacesOf = (own: ReadonlyArray<PluginAccount>, { libraries }: CurrentLibrary) => {
    const found = new Map<string, PluginMarketplace>();
    for (const account of own) {
      const list = libraries[account.agent]?.marketplaces.find(({ home }) => home === account.home);
      for (const market of list?.list ?? []) {
        const key = `${market.name}\n${market.source}`;
        const before = found.get(key);
        found.set(key, {
          ...market,
          ...before,
          count: Math.max(market.count, before?.count ?? 0),
          canRemove: market.canRemove && (before?.canRemove ?? true),
          targets: [...(before?.targets ?? []), account.id],
        });
      }
    }
    return [...found.values()].toSorted((left, right) => (left.name < right.name ? -1 : 1));
  };

  const running = new Set<PluginsInstalled["running"][number]>();
  const installed = Effect.gen(function* () {
    const state = yield* installedNow;
    return {
      ...state,
      marketplaces: marketplacesOf(yield* accounts, yield* store.current),
      running: [...running],
    } satisfies PluginsInstalled;
  }).pipe(Effect.withSpan("Plugins.installed"));

  const options = Effect.fn("Plugins.options")(function* (input: PluginsOptionsInput) {
    const pluginId = yield* checkPluginId(input.pluginId);
    const account = (yield* accounts).find(
      ({ id, others }) =>
        id === input.targetId || others.some(({ id: other }) => other === input.targetId),
    );
    if (account === undefined) {
      return yield* new PluginsError({
        reason: "not-ready",
        message: "This account is not there any more, or it is switched off.",
      });
    }
    // Codex has no values of a plugin's own to ask for.
    if (account.agent !== "claudeAgent") return { options: [] };
    return {
      options: yield* claudePluginOptions(account, pluginId).pipe(Effect.mapError(toPluginsError)),
    };
  }, request);

  const places = Effect.gen(function* () {
    return yield* skillPlaces(yield* settings, yield* accounts);
  });

  // ── Changes ────────────────────────────────────────────────────────

  const turn = yield* Semaphore.make(1);

  const idsOf = (touched: ReadonlyArray<PluginAccount>) =>
    touched.flatMap(({ id, others }) => [id, ...others.map((other) => other.id)]);
  const rescanAccounts = (ids: Iterable<ProviderInstanceId>) =>
    Effect.forEach(new Set(ids), (id) => providers.rescanInstance(id), { discard: true }).pipe(
      Effect.catchCause(() => Effect.logDebug("An agent could not be read again after a change.")),
      Effect.forkIn(scope),
    );

  const perform = Effect.fn("Plugins.change")(function* (change: PluginsChange) {
    if (change.type === "skill.add" || change.type === "skill.remove") {
      const { name, results } =
        change.type === "skill.add"
          ? yield* addSkill(change.path, yield* places, change.places)
          : yield* removeSkill(change.name);
      const failed = results.find(({ ok }) => !ok);
      if (failed !== undefined && results.every(({ ok }) => !ok)) {
        return yield* new PluginsError({
          reason: "failed",
          message: failed.message ?? "It did not work.",
        });
      }
      yield* rescanAccounts([...idsOf(yield* accounts), ...sharedSkillReaders(yield* settings)]);
      return { name, results, connect: [] } satisfies PluginsChangeResult;
    }
    const outcome = yield* runAgentChange(change, {
      accounts: yield* accounts,
      upToDate: store.upToDate,
      looks,
      scope,
    });
    const agents = new Set(outcome.touched.map(({ agent }) => agent));
    if (change.type !== "configure") for (const agent of agents) yield* store.outdate(agent);
    // The page goes to the marketplace next, so its rows have to be there.
    if (change.type.startsWith("marketplace.") && agents.size > 0) yield* store.upToDate;
    yield* rescanAccounts(idsOf(outcome.touched));
    return outcome.failure === undefined ? outcome.result : yield* outcome.failure;
  });

  const describe = (change: PluginsChange) => {
    switch (change.type) {
      case "install":
        return { subject: change.id, targets: change.targets };
      case "marketplace.add":
        return { subject: change.source, targets: change.targets };
      case "marketplace.update":
      case "marketplace.remove":
        return { subject: change.name, targets: change.targets };
      case "skill.add":
        return { subject: change.path, targets: [] as ReadonlyArray<ProviderInstanceId> };
      case "skill.remove":
        return { subject: change.name, targets: [] as ReadonlyArray<ProviderInstanceId> };
      default:
        return { subject: change.pluginId, targets: [change.targetId] };
    }
  };

  const change = Effect.fn("Plugins.change")(function* (input: PluginsChange) {
    // An address may hold a password, so a refused one never gets into the list below.
    if (input.type === "marketplace.add") yield* marketplaceSource(input.source);
    const entry = { ...describe(input), action: input.type, startedAt: yield* nowIso };
    const fiber = yield* Effect.suspend(() => {
      running.add(entry);
      return turn
        .withPermits(1)(perform(input))
        .pipe(
          provided,
          Effect.ensuring(
            Effect.sync(() => {
              running.delete(entry);
              changesMade += 1;
              installedKept = undefined;
            }),
          ),
          // The agent finishes what it began, whether or not anybody still waits.
          Effect.forkIn(scope, { startImmediately: true }),
        );
    }).pipe(Effect.uninterruptible);
    return yield* Fiber.join(fiber);
  }, request);

  return Plugins.of({
    overview: Effect.fn("Plugins.overview")(function* ({ kind }) {
      const { library, sources } = yield* store.current;
      return { ...libraryOverview(library, kind, yield* nowIso), sources };
    }, request),
    search: Effect.fn("Plugins.search")(function* (input) {
      return searchLibrary((yield* store.current).library, input, yield* nowIso);
    }, request),
    registrySearch: Effect.fn("Plugins.registrySearch")((input) => registry.search(input), request),
    detail,
    icons: Effect.fn("Plugins.icons")(function* ({ ids }) {
      const { library } = yield* store.current;
      const wanted = yield* Effect.forEach(
        new Set(ids),
        Effect.fnUntraced(function* (id) {
          if (!id.startsWith(REGISTRY_ID)) return { id, row: library.byId.get(id) };
          const server = yield* registry.known(id.slice(REGISTRY_ID.length));
          return { id, address: server && registryAddress(server) };
        }),
      );
      return yield* pluginIcons.icons(wanted);
    }, request),
    refresh: request(
      Effect.suspend(() => {
        // Somebody may have changed the plugins in the agent itself.
        changesMade += 1;
        installedKept = undefined;
        return store.refresh;
      }),
    ),
    installed: request(installed),
    inspect,
    options,
    skillCheck: Effect.fn("Plugins.skillCheck")(function* ({ path }) {
      return yield* checkSkill(path, yield* places);
    }, request),
    change,
  });
});

export const layer = Layer.effect(Plugins, make);
