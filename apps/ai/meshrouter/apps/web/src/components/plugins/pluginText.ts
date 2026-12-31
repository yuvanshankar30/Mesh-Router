import type { PluginItem, PluginPart } from "@meshrouter/contracts/plugins";
import type { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

const PART_LABELS: Record<PluginPart, string> = {
  mcp: msg("Connector"),
  skills: msg("Skills"),
  commands: msg("Commands"),
  agents: msg("Agents"),
  hooks: msg("Hooks"),
  lsp: msg("Language server"),
};

/** What it is, in a row: "MCP server", "Connector, Skills", or "Plugin" while nobody has looked. */
export function pluginTypeLabel(
  { kind, parts }: Pick<PluginItem, "kind" | "parts">,
  resolve: MessageResolver,
): string {
  if (kind === "mcp") return resolve(msg("MCP server"));
  if (parts === undefined || parts.length === 0) return resolve(msg("Plugin"));
  return parts
    .slice(0, 3)
    .map((part) => resolve(PART_LABELS[part]))
    .join(", ");
}

/** The product names of the agents that have plugins. They stay as they are in every language. */
export function pluginAgentName(driver: ProviderDriverKind | string): string {
  return driver === "claudeAgent" ? "Claude" : driver === "codex" ? "Codex" : driver;
}
