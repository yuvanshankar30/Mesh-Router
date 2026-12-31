/**
 * The agent accounts plugins can go to. Accounts that share a settings folder share its plugins, so
 * they are one target.
 */
import { PROVIDER_DISPLAY_NAMES } from "@meshrouter/contracts/model";
import { PluginsError } from "@meshrouter/contracts/plugins";
import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import {
  ClaudeSettings,
  CodexSettings,
  resolveProviderInstanceEnabled,
  type ServerSettings,
} from "@meshrouter/contracts/settings";
import {
  mergeProviderInstanceEnvironment,
  withVendorCliInstallPath,
} from "@meshrouter/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@meshrouter/provider-core/server/pathExpansion";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as CodexInstallation from "../provider/CodexInstallation.ts";
import {
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  resolveClaudeHomePath,
} from "../provider/Drivers/ClaudeHome.ts";
import { resolveCodexHomeLayout } from "../provider/Drivers/CodexHomeLayout.ts";
import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
import { PLUGIN_AGENTS, type PluginAgent } from "./library.ts";

/** Why an agent could not be asked. The message is safe to show. */
export class PluginAgentError extends Schema.TaggedError<PluginAgentError>()("PluginAgentError", {
  state: Schema.Literals(["missing", "old", "failed"]),
  message: Schema.String,
  offline: Schema.Boolean,
}) {}

export const isPluginAgentError = Schema.is(PluginAgentError);

export const AGENT_NAMES: Readonly<Record<PluginAgent, string>> = {
  claudeAgent: "Claude Code",
  codex: "Codex",
};

export const agentMissing = (agent: PluginAgent) =>
  new PluginAgentError({
    state: "missing",
    message: `Install ${AGENT_NAMES[agent]} first.`,
    offline: false,
  });

export const agentTooOld = (agent: PluginAgent) =>
  new PluginAgentError({
    state: "old",
    message: `Update ${AGENT_NAMES[agent]} first.`,
    offline: false,
  });

const MESSAGE_MAX_CHARS = 300;
const OFFLINE =
  /could not resolve|couldn't connect|connection (?:refused|reset|timed out)|network|offline|timed out|unable to access|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|fetch failed/i;

/** The agent's own words, cut short and without a sign-in written into an address. */
export const agentFailed = (agent: PluginAgent, words: string | undefined) => {
  const line = (words ?? "")
    .replace(/\/\/[^\s/@]+@/g, "//")
    .replace(/\s+/g, " ")
    .trim();
  return new PluginAgentError({
    state: "failed",
    message:
      line === ""
        ? `${AGENT_NAMES[agent]} did not finish.`
        : line.length <= MESSAGE_MAX_CHARS
          ? line
          : `${line.slice(0, MESSAGE_MAX_CHARS - 1)}…`,
    offline: OFFLINE.test(line),
  });
};

export const toPluginsError = (error: PluginAgentError) =>
  new PluginsError({
    reason: error.state !== "failed" ? "not-ready" : error.offline ? "offline" : "failed",
    message: error.message,
  });

export interface PluginAccount {
  readonly id: ProviderInstanceId;
  readonly agent: PluginAgent;
  readonly name: string;
  /** The other accounts that get the same plugins. */
  readonly others: ReadonlyArray<{ readonly id: ProviderInstanceId; readonly name: string }>;
  /** The settings folder the plugins are kept in. */
  readonly home: string;
  /** Absent when MeshRouter's own copy of the agent isn't set up. */
  readonly command: string | undefined;
  readonly launchArgs: string;
  readonly environment: NodeJS.ProcessEnv;
}

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

/**
 * The environment for a spawn that adds to the server's own: a variable the agent must not see has
 * to be named to be left out, and its home is always the one MeshRouter works with.
 */
const spawnEnvironment = Effect.fnUntraced(function* (environment: NodeJS.ProcessEnv) {
  const host = yield* HostProcess.Environment;
  const left: NodeJS.ProcessEnv = {};
  for (const name of Object.keys(host)) if (!(name in environment)) left[name] = undefined;
  return (yield* HostProcess.isWindows)
    ? { ...left, ...environment }
    : { ...left, ...environment, HOME: yield* HostProcess.HomeDirectory };
});

const claudeAccount = Effect.fnUntraced(function* (instance: ProviderInstanceConfig) {
  const config = Option.getOrUndefined(decodeClaudeSettings(instance.config ?? {}));
  if (config === undefined) return undefined;
  // Without a folder of its own the variable stays unset, as when the agent runs: naming the
  // default folder would make Claude Code look for its settings and saved keys elsewhere.
  const environment = yield* makeClaudeEnvironment(
    config,
    yield* mergeClaudeProcessEnvironment(
      { ...config, enabled: false },
      instance.environment,
      yield* HostProcess.Environment,
    ),
  );
  return {
    home: yield* resolveClaudeHomePath(config, environment),
    command: expandHomePath(config.binaryPath, yield* HostProcess.HomeDirectory) || "claude",
    launchArgs: "",
    environment,
  };
});

const codexAccount = Effect.fnUntraced(function* (instance: ProviderInstanceConfig) {
  const config = Option.getOrUndefined(decodeCodexSettings(instance.config ?? {}));
  if (config === undefined) return undefined;
  const environment = yield* withVendorCliInstallPath(
    yield* mergeProviderInstanceEnvironment(instance.environment, yield* HostProcess.Environment),
  );
  const managed = config.setupMode === "managed";
  const inherited = environment.CODEX_HOME?.trim() ?? "";
  const { sharedHomePath } = yield* resolveCodexHomeLayout(
    !managed && config.homePath.trim() === "" && inherited !== ""
      ? { ...config, homePath: inherited }
      : config,
  );
  const installation = yield* CodexInstallation.CodexInstallation;
  return {
    // A second sign-in links the shared folder's settings and plugins.
    home: sharedHomePath,
    command: managed
      ? yield* installation.resolve().pipe(
          Effect.map((executable): string | undefined => executable.executablePath),
          Effect.orElseSucceed(() => undefined),
        )
      : expandHomePath(config.binaryPath, yield* HostProcess.HomeDirectory) || "codex",
    launchArgs: config.launchArgs,
    environment,
  };
});

/** The accounts of the agents whose plugins MeshRouter manages, the switched-off ones left out. */
export const pluginAccounts = Effect.fn("Plugins.accounts")(function* (settings: ServerSettings) {
  const fs = yield* FileSystem.FileSystem;
  const instances = Object.entries(deriveProviderInstanceConfigMap(settings)) as Array<
    [ProviderInstanceId, ProviderInstanceConfig]
  >;
  const accounts: Array<PluginAccount> = [];
  for (const agent of PLUGIN_AGENTS) {
    const driver = ProviderDriverKind.make(agent);
    const first = defaultInstanceIdForDriver(driver);
    const targets = new Map<string, PluginAccount>();
    // The agent's own account first, so it gives a shared folder its name.
    const own = instances
      .filter(
        ([, instance]) => instance.driver === agent && resolveProviderInstanceEnabled(instance),
      )
      .toSorted(([left], [right]) => Number(right === first) - Number(left === first));
    for (const [id, instance] of own) {
      const found = yield* agent === "claudeAgent"
        ? claudeAccount(instance)
        : codexAccount(instance);
      if (found === undefined) continue;
      const name =
        instance.displayName ?? (id === first ? (PROVIDER_DISPLAY_NAMES[driver] ?? id) : id);
      const key = yield* fs.realPath(found.home).pipe(Effect.orElseSucceed(() => found.home));
      const shared = targets.get(key);
      targets.set(
        key,
        shared === undefined
          ? {
              ...found,
              id,
              agent,
              name,
              others: [],
              environment: yield* spawnEnvironment(found.environment),
            }
          : { ...shared, others: [...shared.others, { id, name }] },
      );
    }
    accounts.push(...targets.values());
  }
  return accounts;
});

/** A folder as a person reads it, with the home folder as `~`. */
export const tildePath = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  return folder === home || folder.startsWith(`${home}${path.sep}`)
    ? `~${folder.slice(home.length)}`
    : folder;
});
