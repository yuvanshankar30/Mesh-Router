import * as Schema from "effect/Schema";

import { McpServerTransport } from "./agentTools.ts";
import { ForwardCompatibleArray, IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

/**
 * The Plugins page: one library of agent plugins, skills and MCP servers for one computer.
 *
 * Plugins are installed by the agent that runs them, through its own commands. An MCP server from
 * the open registry becomes one of MeshRouter's own servers instead (`mcpServers` in settings), so
 * every agent gets it. Item ids are the server's: clients send them back and never take them apart.
 */

/** A page of the library, and the most icons one request may ask for. */
export const PLUGINS_PAGE_SIZE = 60;
const PLUGINS_QUERY_MAX_CHARS = 100;

const PluginItemId = TrimmedNonEmptyString.check(Schema.isMaxLength(512));
/** Absolute, or starting with `~`. */
const FolderPath = TrimmedNonEmptyString.check(Schema.isMaxLength(4096));

/** What a plugin brings, in the order it is named. */
export const PluginPart = Schema.Literals(["mcp", "skills", "commands", "agents", "hooks", "lsp"]);
export type PluginPart = typeof PluginPart.Type;

/** The switch at the top of the page. */
export const PluginKindFilter = Schema.Literals(["all", "connectors", "skills"]);
export type PluginKindFilter = typeof PluginKindFilter.Type;

/** One row of the library. */
export const PluginItem = Schema.Struct({
  id: PluginItemId,
  /** `mcp`: a server from the open registry, saved to MeshRouter's own list. */
  kind: Schema.Literals(["plugin", "mcp"]),
  name: Schema.String,
  /** The publisher's own words, cut to 240 characters. */
  description: Schema.optionalKey(Schema.String),
  /** As the marketplace names it; for the registry, the site or GitHub owner it proved. */
  publisher: Schema.optionalKey(Schema.String),
  /** `owner/name` on GitHub, else the address without its scheme. */
  repository: Schema.optionalKey(Schema.String),
  /** The agents that can install it. Empty for `mcp`: every agent gets it. */
  agents: Schema.Array(ProviderDriverKind),
  marketplace: Schema.optionalKey(Schema.String),
  /** Absent while nobody has looked inside. */
  parts: Schema.optionalKey(ForwardCompatibleArray(PluginPart)),
  /** A `PluginCategory.id`. */
  category: Schema.optionalKey(Schema.String),
  /** Installs its agent's publisher counted. Absent when nobody counts them. */
  installs: Schema.optionalKey(Schema.Number),
  updatedAt: Schema.optionalKey(IsoDateTime),
  /** Other ids the same plugin is installed under, from a second marketplace that lists it. */
  aliases: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PluginItem = typeof PluginItem.Type;

/** `workflows` bring skills, commands or agents and no MCP server. */
export const PluginSectionId = Schema.Literals(["popular", "workflows", "featured", "updated"]);
export type PluginSectionId = typeof PluginSectionId.Type;

export const PluginCategory = Schema.Struct({
  /** Lowercase; clients translate the ones they know and show `name` for the rest. */
  id: TrimmedNonEmptyString,
  name: Schema.String,
  count: Schema.Number,
});
export type PluginCategory = typeof PluginCategory.Type;

/** Where a part of the list came from. A `saved` one is the last good answer. */
export const PluginSourceState = Schema.Struct({
  driver: ProviderDriverKind,
  state: Schema.Literals(["fresh", "saved", "failed"]),
  readAt: Schema.optionalKey(IsoDateTime),
  message: Schema.optionalKey(Schema.String),
});
export type PluginSourceState = typeof PluginSourceState.Type;

export const PluginsOverviewInput = Schema.Struct({ kind: PluginKindFilter });
export type PluginsOverviewInput = typeof PluginsOverviewInput.Type;

export const PluginsOverview = Schema.Struct({
  /** In page order, only those with something true to show. At most 12 items each. */
  sections: ForwardCompatibleArray(
    Schema.Struct({ id: PluginSectionId, items: Schema.Array(PluginItem), total: Schema.Number }),
  ),
  /** Most entries first. */
  categories: Schema.Array(PluginCategory),
  marketplaces: Schema.Array(Schema.Struct({ name: Schema.String, count: Schema.Number })),
  total: Schema.Number,
  /** For connectors and skills: how many more are left out because nobody has looked inside. */
  unknown: Schema.optionalKey(Schema.Number),
  /** The day the install counts are from. */
  installsAsOf: Schema.optionalKey(IsoDateTime),
  /** One per agent that has plugins and is switched on here. Empty: this computer has none. */
  sources: Schema.Array(PluginSourceState),
});
export type PluginsOverview = typeof PluginsOverview.Type;

export const PluginSort = Schema.Literals(["best", "installs", "updated", "name"]);
export type PluginSort = typeof PluginSort.Type;

export const PluginsSearchInput = Schema.Struct({
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(PLUGINS_QUERY_MAX_CHARS))),
  kind: PluginKindFilter,
  section: Schema.optionalKey(PluginSectionId),
  category: Schema.optionalKey(Schema.String),
  marketplace: Schema.optionalKey(Schema.String),
  agent: Schema.optionalKey(ProviderDriverKind),
  /** Unset: best match with a query, else the section's own order, else most installs, then name. */
  sort: Schema.optionalKey(PluginSort),
  offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type PluginsSearchInput = typeof PluginsSearchInput.Type;

/** At most `PLUGINS_PAGE_SIZE` items from `offset`. */
export const PluginsSearchResult = Schema.Struct({
  items: Schema.Array(PluginItem),
  total: Schema.Number,
  /** As `PluginsOverview.unknown`, among those that match. */
  unknown: Schema.optionalKey(Schema.Number),
});
export type PluginsSearchResult = typeof PluginsSearchResult.Type;

export const PluginsRegistrySearchInput = Schema.Struct({
  query: TrimmedNonEmptyString.check(
    Schema.isMinLength(3),
    Schema.isMaxLength(PLUGINS_QUERY_MAX_CHARS),
  ),
  cursor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1024))),
});
export type PluginsRegistrySearchInput = typeof PluginsRegistrySearchInput.Type;

export const PluginsRegistrySearchResult = Schema.Struct({
  items: Schema.Array(PluginItem),
  nextCursor: Schema.optionalKey(Schema.String),
  /** `saved`: the registry did not answer, so this is an earlier answer. */
  state: Schema.Literals(["fresh", "saved"]),
});
export type PluginsRegistrySearchResult = typeof PluginsRegistrySearchResult.Type;

// ── Detail ───────────────────────────────────────────────────────────

const NamedPart = Schema.Struct({
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
});

/** A value a plugin asks for. A secret one is written, never read back. */
export const PluginOption = Schema.Struct({
  name: TrimmedNonEmptyString,
  title: Schema.String,
  description: Schema.optionalKey(Schema.String),
  type: Schema.Literals(["string", "number", "boolean", "folder", "file"]),
  required: Schema.Boolean,
  secret: Schema.Boolean,
  choices: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Whether the computer holds a value. Known for an installed plugin only. */
  saved: Schema.optionalKey(Schema.Boolean),
});
export type PluginOption = typeof PluginOption.Type;

const contentsFields = {
  /**
   * False when something could not be read, so what it runs is not known. The files were read for a
   * complete one; nothing of the plugin has run.
   */
  complete: Schema.Boolean,
  /** What could not be read, by file or name. */
  unread: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The commit whose files were read. */
  commit: Schema.optionalKey(Schema.String),
  hooks: Schema.Array(
    Schema.Struct({ event: Schema.String, command: Schema.optionalKey(Schema.String) }),
  ),
  mcpServers: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      /** Its command line or address, with any written secret left out. */
      runs: Schema.optionalKey(Schema.String),
      local: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  lspServers: Schema.Array(
    Schema.Struct({ name: Schema.String, runs: Schema.optionalKey(Schema.String) }),
  ),
  /** Files it adds to the agent's PATH, and commands that make a sign-in for its servers. */
  programs: Schema.Array(Schema.String),
  skills: Schema.Array(NamedPart),
  commands: Schema.Array(NamedPart),
  agents: Schema.Array(NamedPart),
  workflows: Schema.optionalKey(Schema.Array(NamedPart)),
  options: Schema.Array(PluginOption),
};

export const PluginContents = Schema.Struct({
  ...contentsFields,
  /** Other plugins the agent installs with it, theirs included. */
  dependencies: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        /** The agent's own name for it, `plugin@marketplace`. */
        pluginId: Schema.String,
        ...contentsFields,
      }),
    ),
  ),
  /**
   * Stands for exactly these files, dependencies included. Sent back with an install or update,
   * which is refused when other files would come.
   */
  digest: Schema.optionalKey(Schema.String),
});
export type PluginContents = typeof PluginContents.Type;

/** A registry server as MeshRouter would save it. */
export const PluginMcpServer = Schema.Struct({
  /** A name MeshRouter accepts and has not used yet. */
  suggestedName: TrimmedNonEmptyString,
  /** Absent when MeshRouter can't run it. Secret values are empty, for the person to enter. */
  transport: Schema.optionalKey(McpServerTransport),
  unsupported: Schema.optionalKey(Schema.Literals(["sse", "package", "template"])),
  /** What the publisher says about each variable or header, by name. */
  inputs: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.optionalKey(Schema.String),
      required: Schema.Boolean,
      secret: Schema.Boolean,
    }),
  ),
});
export type PluginMcpServer = typeof PluginMcpServer.Type;

export const PluginsItemInput = Schema.Struct({ id: PluginItemId });
export type PluginsItemInput = typeof PluginsItemInput.Type;

export const PluginsInspectInput = Schema.Struct({
  id: PluginItemId,
  /** Reads the copy this account has installed instead of the newest one. */
  installedOn: Schema.optionalKey(ProviderInstanceId),
});
export type PluginsInspectInput = typeof PluginsInspectInput.Type;

/** Why an account can't install it. */
export const PluginBlock = Schema.Literals([
  /** Its marketplace makes the plugin by running a command, which MeshRouter doesn't do. */
  "command",
  /** The agent or the account's owner does not allow it. */
  "policy",
  /** Another agent's plugin. */
  "agent",
]);
export type PluginBlock = typeof PluginBlock.Type;

export const PluginDetail = Schema.Struct({
  item: PluginItem,
  /** In full. */
  description: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  /** Sent back with an install, which is refused when the library has moved on since. */
  commit: Schema.optionalKey(Schema.String),
  license: Schema.optionalKey(Schema.String),
  links: Schema.Struct({
    /** https only. The place its files come from. */
    source: Schema.optionalKey(Schema.String),
    homepage: Schema.optionalKey(Schema.String),
    documentation: Schema.optionalKey(Schema.String),
    privacy: Schema.optionalKey(Schema.String),
  }),
  /** One per account of the item's agents. Empty for `mcp`. */
  targets: Schema.Array(
    Schema.Struct({
      targetId: ProviderInstanceId,
      /** Installing adds this marketplace to the account first. */
      addsMarketplace: Schema.optionalKey(Schema.String),
      blocked: Schema.optionalKey(PluginBlock),
    }),
  ),
  /** Null: not looked at yet. `plugins.inspect` reads the files. */
  contents: Schema.NullOr(PluginContents),
  mcp: Schema.optionalKey(PluginMcpServer),
});
export type PluginDetail = typeof PluginDetail.Type;

export const PluginsIconsInput = Schema.Struct({
  ids: Schema.Array(PluginItemId).check(Schema.isMaxLength(PLUGINS_PAGE_SIZE)),
});
export type PluginsIconsInput = typeof PluginsIconsInput.Type;

/** Small data URLs by item id. An item without one is left out. */
export const PluginsIcons = Schema.Struct({ icons: Schema.Record(Schema.String, Schema.String) });
export type PluginsIcons = typeof PluginsIcons.Type;

// ── What this computer has ───────────────────────────────────────────

/** An agent account plugins can go to. Accounts that share one set-up are one target. */
export const PluginTarget = Schema.Struct({
  id: ProviderInstanceId,
  driver: ProviderDriverKind,
  name: Schema.String,
  /** The other accounts that get the same plugins. */
  alsoFor: Schema.Array(Schema.String),
  /** `old`: the agent is too old to manage plugins. */
  state: Schema.Literals(["ready", "missing", "old", "failed"]),
  message: Schema.optionalKey(Schema.String),
});
export type PluginTarget = typeof PluginTarget.Type;

export const InstalledPlugin = Schema.Struct({
  targetId: ProviderInstanceId,
  /** The agent's own name for it, `plugin@marketplace`. */
  pluginId: TrimmedNonEmptyString,
  /** Its row in the library. Absent once its marketplace no longer lists it. */
  itemId: Schema.optionalKey(PluginItemId),
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  publisher: Schema.optionalKey(Schema.String),
  repository: Schema.optionalKey(Schema.String),
  marketplace: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  /** A newer version its marketplace has. */
  newVersion: Schema.optionalKey(Schema.String),
  parts: Schema.optionalKey(ForwardCompatibleArray(PluginPart)),
  enabled: Schema.Boolean,
  /** False when a project or an administrator installed it: MeshRouter only shows it. */
  canChange: Schema.Boolean,
  /** It asks for values the account does not have yet. */
  needsSetup: Schema.Boolean,
  /** Whether it has values to fill in at all. */
  hasSettings: Schema.optionalKey(Schema.Boolean),
  /** Names of the other plugins here that it needs. They stay when it is removed. */
  uses: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type InstalledPlugin = typeof InstalledPlugin.Type;

export const PluginMarketplace = Schema.Struct({
  name: TrimmedNonEmptyString,
  /** `owner/name`, an address, or a folder with the home folder written as `~`. */
  source: Schema.String,
  /** A folder on this computer. */
  local: Schema.Boolean,
  targets: Schema.Array(ProviderInstanceId),
  count: Schema.Number,
  updatedAt: Schema.optionalKey(IsoDateTime),
  /** False for one that comes with the agent. */
  canRemove: Schema.Boolean,
});
export type PluginMarketplace = typeof PluginMarketplace.Type;

/** A folder agents load skills from. */
export const SkillPlace = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** Who reads it: "Claude", "Codex, OpenCode". */
  name: Schema.String,
  path: Schema.String,
});
export type SkillPlace = typeof SkillPlace.Type;

export const InstalledSkill = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.optionalKey(Schema.String),
  places: Schema.Array(Schema.String),
  /** Copied in from this page, so this page may remove it. */
  addedHere: Schema.Boolean,
});
export type InstalledSkill = typeof InstalledSkill.Type;

export const PluginsInstalled = Schema.Struct({
  targets: Schema.Array(PluginTarget),
  plugins: Schema.Array(InstalledPlugin),
  marketplaces: Schema.Array(PluginMarketplace),
  skillPlaces: Schema.Array(SkillPlace),
  skills: Schema.Array(InstalledSkill),
  /** Changes still running, also those another window started. Poll while there are any. */
  running: Schema.Array(
    Schema.Struct({
      /** An item id, `plugin@marketplace`, a marketplace or a skill name. */
      subject: Schema.String,
      action: Schema.String,
      targets: Schema.Array(ProviderInstanceId),
      startedAt: IsoDateTime,
    }),
  ),
});
export type PluginsInstalled = typeof PluginsInstalled.Type;

export const PluginsOptionsInput = Schema.Struct({
  targetId: ProviderInstanceId,
  pluginId: TrimmedNonEmptyString,
});
export type PluginsOptionsInput = typeof PluginsOptionsInput.Type;

export const PluginsOptions = Schema.Struct({ options: Schema.Array(PluginOption) });
export type PluginsOptions = typeof PluginsOptions.Type;

export const PluginsSkillCheckInput = Schema.Struct({ path: FolderPath });
export type PluginsSkillCheckInput = typeof PluginsSkillCheckInput.Type;

/** What is in a skill folder. Nothing is copied yet. */
export const PluginsSkillCheck = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.String,
  files: Schema.Number,
  /** Scripts and programs in it, which an agent may run. */
  programs: Schema.Array(Schema.String),
  /** Places that already have a skill of this name. */
  taken: Schema.Array(Schema.String),
});
export type PluginsSkillCheck = typeof PluginsSkillCheck.Type;

// ── Changes ──────────────────────────────────────────────────────────

const Targets = Schema.Array(ProviderInstanceId).check(Schema.isMinLength(1));

/** Every change to the computer. One runs at a time; the rest wait their turn. */
export const PluginsChange = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("install"),
    id: PluginItemId,
    targets: Targets,
    /** `PluginDetail.commit` as the person saw it. */
    commit: Schema.optionalKey(Schema.String),
    /** `PluginContents.digest` as the person saw it. Absent when the files could not be read. */
    seen: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("update"),
    targetId: ProviderInstanceId,
    pluginId: TrimmedNonEmptyString,
    /** As for an install. */
    seen: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literals(["enable", "disable", "remove"]),
    targetId: ProviderInstanceId,
    pluginId: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("configure"),
    targetId: ProviderInstanceId,
    pluginId: TrimmedNonEmptyString,
    /** Only the ones entered. Values never come back, not even in an error. */
    values: Schema.Array(Schema.Struct({ name: TrimmedNonEmptyString, value: Schema.String })),
  }),
  Schema.Struct({
    type: Schema.Literal("marketplace.add"),
    /** `owner/name`, `owner/name@branch`, an https or ssh git address, or a folder. */
    source: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
    targets: Targets,
  }),
  Schema.Struct({
    type: Schema.Literals(["marketplace.update", "marketplace.remove"]),
    name: TrimmedNonEmptyString,
    targets: Targets,
  }),
  Schema.Struct({
    type: Schema.Literal("skill.add"),
    path: FolderPath,
    places: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
  }),
  Schema.Struct({ type: Schema.Literal("skill.remove"), name: TrimmedNonEmptyString }),
]);
export type PluginsChange = typeof PluginsChange.Type;

/** Succeeds when at least one account took the change; the rest say why not. */
export const PluginsChangeResult = Schema.Struct({
  /** The marketplace or skill added. */
  name: Schema.optionalKey(Schema.String),
  results: Schema.Array(
    Schema.Struct({
      targetId: Schema.optionalKey(ProviderInstanceId),
      /** The installed plugin's name there. */
      pluginId: Schema.optionalKey(Schema.String),
      ok: Schema.Boolean,
      /** Why it failed, or what a person should know although it worked. */
      message: Schema.optionalKey(Schema.String),
      /** Other plugins that came with it, `plugin@marketplace`. */
      also: Schema.optionalKey(Schema.Array(Schema.String)),
      needsSetup: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  /** Services the agent itself must be connected to first, with the page for it. */
  connect: Schema.Array(
    Schema.Struct({ name: Schema.String, url: Schema.optionalKey(Schema.String) }),
  ),
});
export type PluginsChangeResult = typeof PluginsChangeResult.Type;

export const PluginsErrorReason = Schema.Literals([
  /** Not in the library any more. */
  "not-found",
  /** The library moved on since the person looked: show it again and ask again. */
  "changed",
  "blocked",
  /** No account can do it: the agent is missing or too old. */
  "not-ready",
  /** GitHub, the registry or the agent's own list can't be reached. */
  "offline",
  /** The folder, address or value is not usable; the message says what is wrong. */
  "invalid",
  "failed",
]);
export type PluginsErrorReason = typeof PluginsErrorReason.Type;

/** Safe to show: never carries a value, a key or a whole command output. */
export class PluginsError extends Schema.TaggedError<PluginsError>()("PluginsError", {
  reason: PluginsErrorReason,
  message: TrimmedNonEmptyString,
}) {}
