import type { AgentMcpServer, McpServerConfig } from "@meshrouter/contracts/agentTools";
import type {
  InstalledPlugin,
  InstalledSkill,
  PluginItem,
  PluginKindFilter,
  PluginMcpServer,
  PluginPart,
} from "@meshrouter/contracts/plugins";
import type { McpGatewayServer } from "@meshrouter/contracts/provider";

/** Why a row wants attention, most urgent first. */
export type Need = "sign-in" | "setup" | "update" | "failed";
const NEEDS: ReadonlyArray<Need | null> = ["sign-in", "setup", "update", "failed", null];

export interface PluginEntry {
  readonly type: "plugin";
  readonly key: string;
  readonly name: string;
  /** Absent once no marketplace lists it: it has no page of its own. */
  readonly itemId: string | undefined;
  readonly parts: ReadonlyArray<PluginPart> | undefined;
  /** One per account that has it. */
  readonly accounts: ReadonlyArray<InstalledPlugin>;
  readonly need: Need | null;
}

export interface ServerEntry {
  readonly type: "server";
  readonly key: string;
  readonly name: string;
  readonly config: McpServerConfig;
  readonly gateway: McpGatewayServer | undefined;
  readonly need: Need | null;
}

export interface SkillEntry {
  readonly type: "skill";
  readonly key: string;
  readonly name: string;
  readonly skill: InstalledSkill;
  readonly on: boolean;
  readonly need: null;
}

export type InstalledEntry = PluginEntry | ServerEntry | SkillEntry;

export interface InstalledSources {
  readonly plugins: ReadonlyArray<InstalledPlugin>;
  readonly skills: ReadonlyArray<InstalledSkill>;
  readonly servers: Readonly<Record<string, McpServerConfig>>;
  readonly gateway: ReadonlyArray<McpGatewayServer>;
  readonly found: ReadonlyArray<AgentMcpServer>;
  /** Servers an agent reported it could not start. */
  readonly failed: ReadonlySet<string>;
  readonly disabledSkills: ReadonlyArray<string>;
}

export interface InstalledGroups {
  readonly plugins: ReadonlyArray<PluginEntry>;
  readonly servers: ReadonlyArray<ServerEntry>;
  readonly found: ReadonlyArray<AgentMcpServer>;
  readonly skills: ReadonlyArray<SkillEntry>;
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

function pluginNeed(accounts: ReadonlyArray<InstalledPlugin>): Need | null {
  const changeable = accounts.filter((account) => account.canChange);
  if (changeable.some((account) => account.needsSetup)) return "setup";
  if (changeable.some((account) => account.newVersion !== undefined)) return "update";
  return null;
}

function serverNeed(
  gateway: McpGatewayServer | undefined,
  config: McpServerConfig,
  failed: boolean,
): Need | null {
  if (!config.enabled) return null;
  if (gateway?.signIn === "signed-out" && gateway.unavailable === undefined) return "sign-in";
  return failed ? "failed" : null;
}

/** Whether a plugin, server or skill belongs under the chosen switch. */
function isOfKind(kind: PluginKindFilter, parts: ReadonlyArray<PluginPart> | undefined): boolean {
  if (kind === "all") return true;
  if (kind === "connectors") return parts?.includes("mcp") === true;
  return parts?.some((part) => part === "skills" || part === "commands") === true;
}

/** Joins what the computer has into the page's groups, one row per plugin. */
export function groupInstalled(sources: InstalledSources, kind: PluginKindFilter): InstalledGroups {
  const accounts = new Map<string, Array<InstalledPlugin>>();
  for (const plugin of sources.plugins) {
    const key = plugin.itemId ?? plugin.pluginId;
    const list = accounts.get(key);
    if (list) list.push(plugin);
    else accounts.set(key, [plugin]);
  }
  const plugins = [...accounts].map(([key, list]): PluginEntry => {
    const first = list[0]!;
    return {
      type: "plugin",
      key: `plugin ${key}`,
      name: first.name,
      itemId: first.itemId,
      parts: list.find((account) => account.parts !== undefined)?.parts,
      accounts: list,
      need: pluginNeed(list),
    };
  });
  const gateway = new Map(sources.gateway.map((server) => [server.name as string, server]));
  const servers = Object.entries(sources.servers).map(([name, config]): ServerEntry => ({
    type: "server",
    key: `server ${name}`,
    name,
    config,
    gateway: gateway.get(name),
    need: serverNeed(gateway.get(name), config, sources.failed.has(name)),
  }));
  const disabled = new Set(sources.disabledSkills);
  const skills = sources.skills.map((skill): SkillEntry => ({
    type: "skill",
    key: `skill ${skill.name}`,
    name: skill.name,
    skill,
    on: !disabled.has(skill.name),
    need: null,
  }));
  return {
    plugins: plugins.filter((entry) => isOfKind(kind, entry.parts)).sort(byName),
    servers: isOfKind(kind, ["mcp"]) ? servers.sort(byName) : [],
    found: isOfKind(kind, ["mcp"]) ? [...sources.found].sort(byName) : [],
    skills: isOfKind(kind, ["skills"]) ? skills.sort(byName) : [],
  };
}

/** What the front page lists: what was added, what needs something first, then by name. */
export function frontEntries(groups: InstalledGroups): ReadonlyArray<InstalledEntry> {
  return [...groups.plugins, ...groups.servers, ...groups.skills].sort(
    (left, right) => NEEDS.indexOf(left.need) - NEEDS.indexOf(right.need) || byName(left, right),
  );
}

/** The accounts that have a library item, under its own name or another marketplace's. */
export function accountsWith(
  plugins: ReadonlyArray<InstalledPlugin>,
  item: Pick<PluginItem, "id" | "aliases">,
): ReadonlyArray<InstalledPlugin> {
  return plugins.filter(
    (plugin) => plugin.itemId === item.id || item.aliases?.includes(plugin.pluginId) === true,
  );
}

/** How many plugins came from a marketplace, counting one in two accounts once. */
export function pluginsFrom(plugins: ReadonlyArray<InstalledPlugin>, marketplace: string): number {
  return new Set(
    plugins.filter((plugin) => plugin.marketplace === marketplace).map((plugin) => plugin.pluginId),
  ).size;
}

/** The saved server that already runs the same command or calls the same address. */
export function savedServerName(
  servers: Readonly<Record<string, McpServerConfig>>,
  transport: PluginMcpServer["transport"],
): string | undefined {
  if (transport === undefined) return undefined;
  return Object.entries(servers).find(([, { transport: saved }]) => {
    if (saved.type === "http") return transport.type === "http" && saved.url === transport.url;
    return (
      transport.type === "stdio" &&
      saved.command === transport.command &&
      saved.args.length === transport.args.length &&
      saved.args.every((arg, index) => arg === transport.args[index])
    );
  })?.[0];
}

/** An agent's short name, as rows say it. */
export const agentName = (driver: string): string =>
  driver === "claudeAgent" ? "Claude" : driver === "codex" ? "Codex" : driver;

/** The program a person installs to get that agent. */
export const agentProgram = (driver: string): string =>
  driver === "claudeAgent" ? "Claude Code" : agentName(driver);
