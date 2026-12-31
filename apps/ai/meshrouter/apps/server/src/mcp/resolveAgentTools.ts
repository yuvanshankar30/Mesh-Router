import {
  type AgentToolsList,
  type AgentToolsMcpServer,
  type AgentToolsSkill,
  type ResolvedMcpServer,
  type ThreadToolOverrides,
  isReservedMcpServerName,
  mcpServerTransportSummary,
  suggestMcpServerName,
} from "@meshrouter/contracts/agentTools";
import type { ProjectId } from "@meshrouter/contracts/baseSchemas";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import type { ServerSettings } from "@meshrouter/contracts/settings";
import {
  applyThreadToolOverrides,
  isSkillDisabled,
  isMeshMcpServer,
  mcpServerStartsEagerly,
} from "@meshrouter/shared/agentTools";
import { resolveProjectSettings } from "@meshrouter/shared/projectSettings";
import * as Effect from "effect/Effect";

import type { McpProviderSessionTools } from "@meshrouter/provider-core/server/mcpSession";
import type * as ProviderRegistry from "../provider/ProviderRegistry.ts";

/**
 * A thread's tools from secret-materialized settings: project overrides, then
 * the thread's own, disabled servers dropped. The fingerprint covers the full
 * config (a rotated secret counts) and is only compared, never sent.
 */
export function resolveAgentTools(
  settings: ServerSettings,
  projectId: ProjectId | null,
  threadOverrides?: ThreadToolOverrides,
): McpProviderSessionTools {
  const effective = applyThreadToolOverrides(
    resolveProjectSettings(settings, projectId).settings,
    threadOverrides,
  );
  const servers: ResolvedMcpServer[] = Object.entries(effective.mcpServers)
    .filter(([, server]) => server.enabled)
    .map(([name, { transport }]) => ({
      // Saved before the name was ours. Agents take one server per name, so this one steps aside.
      name: isReservedMcpServerName(name)
        ? suggestMcpServerName(name, new Set(Object.keys(effective.mcpServers)))
        : name,
      transport,
      ...(transport.type === "stdio" && mcpServerStartsEagerly(settings, projectId, name)
        ? { eager: true }
        : {}),
    }))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  // A server MeshRouter itself gives the agent has its own switch; the list only reaches the agent's own.
  const agentServersOff = settings.disabledAgentMcpServers.filter(
    (name) => !isMeshMcpServer(settings, name),
  );
  return agentTools(servers, effective.disabledSkills, agentServersOff);
}

export function agentTools(
  servers: ReadonlyArray<ResolvedMcpServer>,
  skills: ReadonlyArray<string>,
  agentServersOff: ReadonlyArray<string> = [],
): McpProviderSessionTools {
  const disabledSkills = [...new Set(skills)].toSorted();
  const disabledAgentMcpServers = [...new Set(agentServersOff)].toSorted();
  const fingerprint =
    servers.length === 0 && disabledSkills.length === 0 && disabledAgentMcpServers.length === 0
      ? ""
      : JSON.stringify({ servers, disabledSkills, disabledAgentMcpServers });
  return {
    servers,
    disabledSkills,
    ...(disabledAgentMcpServers.length === 0 ? {} : { disabledAgentMcpServers }),
    fingerprint,
  };
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

/**
 * Has every enabled provider scan `cwd` for its skills. Only a folder's first scan is waited for:
 * a later change moves `workspaceRescannedAt`, on which clients ask for the list again.
 */
export const scanWorkspaceTools = Effect.fn("scanWorkspaceTools")(function* (
  registry: Pick<
    ProviderRegistry.ProviderRegistry["Service"],
    "getProviders" | "refreshWorkspaceSnapshot"
  >,
  folder: { readonly cwd: string; readonly scanCwd: string },
) {
  const providers = yield* registry.getProviders;
  yield* Effect.forEach(
    providers.filter((provider) => provider.enabled),
    ({ instanceId }) =>
      registry.refreshWorkspaceSnapshot({ instanceId, ...folder, allowStale: true }),
    { concurrency: "unbounded", discard: true },
  );
});

/**
 * What a thread's sessions get, for a client to show. Skills come from the
 * providers' own scans; one a provider's config already turns off is left out,
 * since MeshRouter can only add "off" rules.
 */
export function listAgentTools(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly overrides: ThreadToolOverrides | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The folder the thread's agents work in; its scanned skills replace the machine's, as in the composer. */
  readonly cwd?: string | undefined;
}): AgentToolsList {
  const project = resolveProjectSettings(input.settings, input.projectId).settings;
  const effective = applyThreadToolOverrides(project, input.overrides);
  const projectEntries =
    input.projectId === null
      ? undefined
      : input.settings.projectSettingsOverrides[input.projectId]?.mcpServers;
  const mcpServers = Object.entries(project.mcpServers)
    .map(([name, server]): AgentToolsMcpServer => {
      const own = projectEntries !== undefined && Object.hasOwn(projectEntries, name);
      return {
        name,
        summary: mcpServerTransportSummary(server.transport),
        definedBy: own && projectEntries[name]!.transport !== undefined ? "project" : "settings",
        settingsEnabled: server.enabled,
        enabled: effective.mcpServers[name]!.enabled,
      };
    })
    .toSorted(byName);
  const skills = new Map<
    string,
    { name: string; description?: string; providers: ProviderInstanceId[] }
  >();
  for (const provider of input.providers) {
    const workspace = provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === input.cwd);
    for (const skill of workspace?.skills ?? provider.skills) {
      if (!skill.enabled) continue;
      const key = skill.name.toLowerCase();
      const entry = skills.get(key) ?? {
        name: skill.name,
        ...(skill.description === undefined ? {} : { description: skill.description }),
        providers: [],
      };
      if (!entry.providers.includes(provider.instanceId)) entry.providers.push(provider.instanceId);
      skills.set(key, entry);
    }
  }
  return {
    mcpServers,
    skills: [...skills.values()]
      .map((skill): AgentToolsSkill => ({
        ...skill,
        settingsEnabled: !isSkillDisabled(project.disabledSkills, skill.name),
        enabled: !isSkillDisabled(effective.disabledSkills, skill.name),
      }))
      .toSorted(byName),
  };
}
