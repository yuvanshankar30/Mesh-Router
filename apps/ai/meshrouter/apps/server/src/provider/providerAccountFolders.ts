// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's symlink has no type argument, and Windows needs a junction to link without elevation.
import * as NodeFSP from "node:fs/promises";

import {
  defaultInstanceIdForDriver,
  type ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceMutation,
} from "@t3tools/contracts/providerInstance";
import { resolveProviderInstanceEnabled, type ServerSettings } from "@t3tools/contracts/settings";
import {
  inheritedProviderCredentialNames,
  PROVIDER_ACCOUNTS_DIRECTORY,
} from "@t3tools/provider-core/server/accountFolder";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

// Any of these on the instance already says which account Claude uses.
const CLAUDE_ACCOUNT_VARIABLES = [
  "CLAUDE_CONFIG_DIR",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];
const CLAUDE_SHARED_ENTRIES = ["skills", "commands", "agents", "CLAUDE.md"];
const PI_SHARED_ENTRIES = ["skills", "prompts", "extensions", "themes"];

const configText = (instance: ProviderInstanceConfig, key: string): string => {
  const config = instance.config;
  if (config === null || typeof config !== "object") return "";
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
};

const setsAny = (instance: ProviderInstanceConfig, names: ReadonlyArray<string>): boolean =>
  (instance.environment ?? []).some((variable) => names.includes(variable.name.toUpperCase()));

/** Whether a new instance names no account of its own, so that it would get the first one's. */
function needsAccountFolder(
  settings: Pick<ServerSettings, "providerInstances">,
  instanceId: string,
  instance: ProviderInstanceConfig,
): boolean {
  const driver: ProviderDriverKind = instance.driver;
  if (instance.apiProvider !== undefined) return false;
  if (instanceId === defaultInstanceIdForDriver(driver)) return false;
  // A built-in one that is on by default is an account too, listed in the settings or not.
  const another = () =>
    resolveProviderInstanceEnabled({ driver }) ||
    Object.values(settings.providerInstances).some((other) => other.driver === driver);
  switch (String(driver)) {
    case "claudeAgent":
      return (
        configText(instance, "homePath") === "" && !setsAny(instance, CLAUDE_ACCOUNT_VARIABLES)
      );
    case "codex":
      return (
        configText(instance, "homePath") === "" &&
        configText(instance, "shadowHomePath") === "" &&
        configText(instance, "setupMode") !== "managed" &&
        !setsAny(instance, ["CODEX_HOME"])
      );
    case "opencode":
      return (
        configText(instance, "serverUrl") === "" &&
        !setsAny(instance, ["XDG_DATA_HOME"]) &&
        another()
      );
    case "pi":
      return !setsAny(instance, ["PI_CODING_AGENT_DIR"]) && another();
    default:
      return false;
  }
}

/** Links one entry of the first account's folder. A link that can't be made is skipped. */
const linkEntry = Effect.fnUntraced(function* (target: string, link: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const info = yield* fileSystem.stat(target).pipe(Effect.option);
  if (info._tag === "None") return;
  const windows = (yield* HostProcess.Platform) === "win32";
  yield* fileSystem.symlink(target, link).pipe(
    Effect.catch((error) =>
      windows && info.value.type === "Directory"
        ? Effect.tryPromise({
            try: () => NodeFSP.symlink(target, link, "junction"),
            catch: () => error,
          })
        : Effect.fail(error),
    ),
    Effect.catch((error) =>
      Effect.logWarning("A new provider account does not share this entry.", {
        target,
        link,
        detail: error.message,
      }),
    ),
  );
});

/**
 * OpenCode's data and state homes also hold other tools' files (mise, pnpm, uv), and commands the
 * agent runs inherit them, so everything but OpenCode's own folder is linked back.
 */
const linkOtherDirectories = Effect.fnUntraced(function* (from: string, into: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fileSystem
    .readDirectory(from)
    .pipe(Effect.orElseSucceed(() => [] as Array<string>));
  for (const name of names) {
    if (name === "opencode") continue;
    const target = path.join(from, name);
    const info = yield* fileSystem.stat(target).pipe(Effect.option);
    if (info._tag === "Some" && info.value.type === "Directory") {
      yield* linkEntry(target, path.join(into, name));
    }
  }
});

/**
 * Gives a `create` mutation for a further account a private folder, so that signing it in leaves
 * the others signed in. Every other mutation comes back unchanged. Nothing here is ever deleted:
 * the folder holds links to the first account's files.
 */
export const withProviderAccountFolder = Effect.fn("withProviderAccountFolder")(function* (input: {
  readonly settings: Pick<ServerSettings, "providerInstances">;
  readonly mutation: ProviderInstanceMutation;
  readonly stateDir: string;
}) {
  const { mutation, settings } = input;
  if (mutation.operation !== "create") return mutation;
  const { instance, instanceId } = mutation;
  if (
    settings.providerInstances[instanceId] !== undefined ||
    !needsAccountFolder(settings, instanceId, instance)
  )
    return mutation;

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const host = yield* HostProcess.Environment;
  const driver = String(instance.driver);
  const root = path.join(input.stateDir, PROVIDER_ACCOUNTS_DIRECTORY);
  // Random, so that a provider added again under an old name never picks up its sign-in.
  const directory = path.join(root, driver, yield* randomUuidV4);
  yield* fileSystem.makeDirectory(directory, { recursive: true });
  for (const made of [root, path.dirname(directory), directory]) {
    yield* fileSystem.chmod(made, 0o700);
  }
  // Where the first account keeps its files, as the server's own programs would find them.
  const folder = (variable: string, ...fallback: ReadonlyArray<string>) => {
    const inherited = host[variable]?.trim();
    return inherited ? path.resolve(expandHomePath(inherited, home)) : path.join(home, ...fallback);
  };

  const withConfig = (key: string): ProviderInstanceConfig => ({
    ...instance,
    config: {
      ...(instance.config !== null && typeof instance.config === "object" ? instance.config : {}),
      [key]: directory,
    },
  });
  const withVariables = (variables: Record<string, string>): ProviderInstanceConfig => ({
    ...instance,
    environment: [
      ...(instance.environment ?? []),
      ...Object.entries(variables).map(([name, value]) => ({ name, value, sensitive: false })),
    ],
  });
  const linkShared = (from: string, names: ReadonlyArray<string>) =>
    Effect.forEach(names, (name) => linkEntry(path.join(from, name), path.join(directory, name)), {
      discard: true,
    });

  let next: ProviderInstanceConfig;
  switch (driver) {
    case "claudeAgent":
      yield* linkShared(folder("CLAUDE_CONFIG_DIR", ".claude"), CLAUDE_SHARED_ENTRIES);
      next = withConfig("homePath");
      break;
    case "codex":
      // The shadow home layout links everything but the sign-in when the instance starts.
      next = withConfig("shadowHomePath");
      break;
    case "opencode": {
      const data = path.join(directory, "data");
      const state = path.join(directory, "state");
      yield* fileSystem.makeDirectory(data, { recursive: true });
      yield* fileSystem.makeDirectory(state, { recursive: true });
      yield* linkOtherDirectories(folder("XDG_DATA_HOME", ".local", "share"), data);
      yield* linkOtherDirectories(folder("XDG_STATE_HOME", ".local", "state"), state);
      next = withVariables({ XDG_DATA_HOME: data, XDG_STATE_HOME: state });
      break;
    }
    default:
      yield* linkShared(folder("PI_CODING_AGENT_DIR", ".pi", "agent"), PI_SHARED_ENTRIES);
      next = withVariables({ PI_CODING_AGENT_DIR: directory });
  }
  return { ...mutation, instance: next };
});

/** Names a sign-in terminal must not inherit for this instance. */
export const inheritedTerminalCredentialNames = (
  instance: ProviderInstanceConfig,
): ReadonlyArray<string> =>
  String(instance.driver) === "claudeAgent"
    ? inheritedProviderCredentialNames(
        "claudeAgent",
        configText(instance, "homePath"),
        instance.environment,
      )
    : [];
