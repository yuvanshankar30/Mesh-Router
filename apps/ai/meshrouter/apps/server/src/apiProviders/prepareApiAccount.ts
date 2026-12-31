/**
 * Turns a saved API account into what the Claude, Codex or Pi driver launches with: its own config
 * folder, the loopback bridge's address and token, and none of the person's own credentials.
 * Nothing here is saved, because the port and token change on every run.
 */
import {
  API_ACCOUNT_KEY_VARIABLE,
  API_ACCOUNT_MARKER_VARIABLE,
  type ServerApiProvider,
} from "@meshrouter/contracts/apiProvider";
import type {
  ProviderInstanceConfig,
  ProviderInstanceId,
  ResolvedProviderInstanceEnvironment,
} from "@meshrouter/contracts/providerInstance";
import { envNamesOf } from "@meshrouter/contracts/envNames";
import type { ManagedPolicySummary } from "@meshrouter/contracts/managedPolicy";
import {
  type ApiProviderEndpoint,
  getApiProvider,
  resolveApiProviderEndpoint,
} from "@meshrouter/shared/apiProviders";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import { readCustomModelEntries } from "@meshrouter/shared/model";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";

import { CLAUDE_HOST_SESSION_VARIABLES } from "../provider/Drivers/ClaudeHome.ts";
import type * as ApiBridge from "./ApiBridge.ts";
import { apiAccountHomePath, apiAccountPiVariables } from "./apiAccountSettings.ts";
import { writePiAccountFiles } from "./piAccountFiles.ts";
import { apiHarnessOf, endpointProblemDetail } from "./problems.ts";

export interface PreparedApiAccount {
  readonly environment: ResolvedProviderInstanceEnvironment;
  /** The decoded driver config with homePath, launchArgs and customModels. */
  readonly config: unknown;
  readonly provider: ServerApiProvider;
  readonly setAccountName: (entry: ProviderInstanceConfig) => void;
}

export type PrepareApiAccount = (input: {
  readonly instanceId: ProviderInstanceId;
  /** `entry.apiProvider` is set. */
  readonly entry: ProviderInstanceConfig;
  readonly environment: ResolvedProviderInstanceEnvironment;
  readonly config: unknown;
}) => Effect.Effect<PreparedApiAccount, { readonly detail: string }, Scope.Scope>;

const BRIDGE_TOKEN_VARIABLE = "MESHROUTER_BRIDGE_TOKEN";
const DEFAULT_CONTEXT_TOKENS = 128_000;
const LOOPBACK_NO_PROXY = "127.0.0.1,localhost";
const INHERITED_PREFIXES = ["CLAUDE_", "ANTHROPIC_", "OPENAI_", "CODEX_"];
// Another Pi's settings would move this account's folder or sessions.
const PI_INHERITED_PREFIXES = [...INHERITED_PREFIXES, "PI_"];
// The driver sets these itself, or clears them.
const DRIVER_OWNED = new Set(["CODEX_HOME", "CLAUDE_CONFIG_DIR"]);
const CLAUDE_DRIVER_OWNED = new Set([
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_MCP_APPS_HOST",
  ...CLAUDE_HOST_SESSION_VARIABLES,
]);

interface LaunchInput {
  readonly endpoint: ApiProviderEndpoint;
  readonly origin: string;
  readonly token: string;
  readonly models: ReadonlyArray<string>;
  /** The smallest context window the account's models are known to have. */
  readonly contextTokens: number;
}

const claudeVariables = ({ endpoint, origin, token, models, contextTokens }: LaunchInput) => {
  const { provider } = endpoint;
  const first = models[0]!;
  const small =
    provider.smallModel && models.includes(provider.smallModel) ? provider.smallModel : first;
  return {
    ANTHROPIC_BASE_URL: origin,
    ANTHROPIC_AUTH_TOKEN: token,
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_MODEL: first,
    ANTHROPIC_DEFAULT_OPUS_MODEL: first,
    ANTHROPIC_DEFAULT_SONNET_MODEL: first,
    ANTHROPIC_DEFAULT_FABLE_MODEL: first,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: small,
    CLAUDE_CODE_SUBAGENT_MODEL: first,
    CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_TELEMETRY: "1",
    CLAUDE_CODE_ATTRIBUTION_HEADER: "0",
    ...(provider.anthropicDialect === "full"
      ? {}
      : { CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1", ENABLE_TOOL_SEARCH: "false" }),
    ...(provider.id === "anthropic"
      ? {}
      : { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(contextTokens) }),
  };
};

// Anthropic runs WebSearch on its own servers, which no other provider has.
const claudeLaunchArgs = (endpoint: ApiProviderEndpoint) =>
  endpoint.provider.id === "anthropic" ? "" : "--disallowedTools WebSearch";

const codexLaunchArgs = ({ endpoint, origin, contextTokens }: LaunchInput) =>
  [
    'model_provider="meshrouter"',
    // Codex stores this provider id in saved sessions, so it must never change.
    `model_providers.meshrouter={name=${JSON.stringify(endpoint.provider.name)},base_url=${JSON.stringify(`${origin}/v1`)},env_key="${BRIDGE_TOKEN_VARIABLE}",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`,
    `shell_environment_policy.exclude=["${BRIDGE_TOKEN_VARIABLE}"]`,
    ...(endpoint.provider.id === "openai"
      ? []
      : [
          `model_context_window=${contextTokens}`,
          'web_search="disabled"',
          'model_reasoning_summary="none"',
          "agents.enabled=false",
          "features.multi_agent=false",
          "features.multi_agent_v2=false",
          "features.goals=false",
          "features.image_generation=false",
          "features.apps=false",
          "features.plugins=false",
        ]),
  ]
    .map((value) => `-c ${JSON.stringify(value)}`)
    .join(" ");

/** Where Pi's installer and npm put `pi`, after PATH's own entries. */
const piPath = Effect.fnUntraced(function* (inherited: NodeJS.ProcessEnv) {
  const windows = (yield* HostProcess.Platform) === "win32";
  const home = yield* HostProcess.HomeDirectory;
  const current = Object.entries(inherited).findLast(([name]) =>
    windows ? name.toUpperCase() === "PATH" : name === "PATH",
  )?.[1];
  if (current === undefined) return undefined;
  const separator = windows ? "\\" : "/";
  const present = new Set(current.split(windows ? ";" : ":"));
  const missing = [
    [home, ".pi", "agent", "bin"],
    [home, ".local", "bin"],
  ]
    .map((segments) => segments.join(separator))
    .filter((directory) => !present.has(directory));
  return [current, ...missing].join(windows ? ";" : ":");
});

export const makePrepareApiAccount = (services: {
  readonly bridge: ApiBridge.ApiBridge["Service"];
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly stateDir: string;
  /** The environment the server's child processes inherit. */
  readonly inheritedEnvironment: NodeJS.ProcessEnv;
  readonly managedPolicy: ManagedPolicySummary | undefined;
}): PrepareApiAccount =>
  Effect.fn("prepareApiAccount")(function* ({ instanceId, entry, environment, config }) {
    const fail = (detail: string) => Effect.fail({ detail });
    // The same rule text generators follow.
    if (services.managedPolicy?.limits?.providers?.allowedDrivers !== undefined) {
      return yield* fail("Your organization's provider policy turns off API providers.");
    }
    const harness = apiHarnessOf(entry.driver);
    if (!entry.apiProvider || harness === undefined) {
      return yield* fail("An API account runs with Claude Code, Codex or Pi.");
    }
    const resolved = resolveApiProviderEndpoint(entry.apiProvider, harness);
    if (!resolved.ok) {
      const name = getApiProvider(entry.apiProvider.id)?.name ?? entry.apiProvider.id;
      return yield* fail(endpointProblemDetail(resolved.problem, name, harness));
    }
    const { endpoint } = resolved;
    const { provider } = endpoint;
    const accountNameOf = (account: ProviderInstanceConfig) =>
      account.displayName?.trim() || provider.name;
    let accountName = accountNameOf(entry);
    const key =
      environment
        .findLast((variable) => variable.name === API_ACCOUNT_KEY_VARIABLE)
        ?.value.trim() ?? "";
    if (!key && provider.keyRequired) return yield* fail(`Add an API key for ${accountName}.`);
    if (/[^\x21-\x7e]/.test(key)) {
      return yield* fail(`The API key for ${accountName} has characters a key can't have.`);
    }
    const driverConfig = config as Readonly<Record<string, unknown>>;
    const models = readCustomModelEntries(driverConfig.customModels).map((model) => model.slug);
    if (models.length === 0) return yield* fail(`Add at least one model for ${accountName}.`);

    // Codex fails to start when CODEX_HOME does not exist.
    const folderProblem = "MeshRouter could not create this account's folder.";
    const homePath = apiAccountHomePath(services.path, services.stateDir, instanceId);
    const makePrivateFolder = (folder: string) =>
      services.fileSystem.makeDirectory(folder, { recursive: true, mode: 0o700 }).pipe(
        Effect.andThen(services.fileSystem.chmod(folder, 0o700)),
        Effect.catch(() => fail(folderProblem)),
      );
    yield* makePrivateFolder(homePath);

    const info = entry.apiProvider.modelInfo ?? {};
    const address = yield* services.bridge
      .register({
        instanceId,
        get accountName() {
          return accountName;
        },
        endpoint,
        apiKey: Redacted.make(key),
        models: models.map((slug) => ({ slug, images: info[slug]?.images })),
      })
      .pipe(Effect.catch((error) => fail(error.detail)));

    const windows = models.flatMap((slug) => info[slug]?.contextWindow ?? []);
    const launch: LaunchInput = {
      endpoint,
      origin: address.origin,
      token: Redacted.value(address.token),
      models,
      contextTokens: windows.length > 0 ? Math.min(...windows) : DEFAULT_CONTEXT_TOKENS,
    };
    const inherited = services.inheritedEnvironment;
    const noProxy = [inherited.NO_PROXY || inherited.no_proxy, LOOPBACK_NO_PROXY]
      .filter(Boolean)
      .join(",");
    let programVariables: Record<string, string>;
    if (harness === "claudeAgent") {
      programVariables = claudeVariables(launch);
    } else if (harness === "codex") {
      programVariables = { [BRIDGE_TOKEN_VARIABLE]: launch.token };
    } else {
      const windows = (yield* HostProcess.Platform) === "win32";
      const personDirectory =
        inherited.PI_CODING_AGENT_DIR?.trim() ||
        services.path.join(yield* HostProcess.HomeDirectory, ".pi", "agent");
      const piVariables = apiAccountPiVariables(services.path, homePath);
      yield* makePrivateFolder(piVariables.PI_CODING_AGENT_DIR);
      yield* writePiAccountFiles({
        directory: piVariables.PI_CODING_AGENT_DIR,
        endpoint,
        origin: address.origin,
        tokenVariable: BRIDGE_TOKEN_VARIABLE,
        models: readCustomModelEntries(driverConfig.customModels).map(({ slug, name }) => ({
          slug,
          name,
          info: info[slug],
        })),
        personSettingsPath: windows
          ? services.path.join(personDirectory, "settings.json")
          : undefined,
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, services.fileSystem),
        Effect.provideService(Path.Path, services.path),
        Effect.catch(() => fail(folderProblem)),
      );
      const path = yield* piPath(inherited);
      programVariables = {
        [BRIDGE_TOKEN_VARIABLE]: launch.token,
        ...piVariables,
        // Pi's own update checks and downloads are not this account's to make.
        PI_OFFLINE: "1",
        ...(path === undefined ? {} : { PATH: path }),
      };
    }
    const own: Record<string, string> = {
      ...programVariables,
      [API_ACCOUNT_MARKER_VARIABLE]: "1",
      NO_PROXY: noProxy,
      no_proxy: noProxy,
    };
    // A shell that carried another program's session would otherwise reach the provider.
    const blanked = [...Object.keys(inherited), "MESHROUTER_CODEX_LAUNCH_ARGS"].filter((name) => {
      const upper = name.toUpperCase();
      return (
        (envNamesOf("MESHROUTER_CODEX_LAUNCH_ARGS").includes(upper) ||
          (harness === "pi" ? PI_INHERITED_PREFIXES : INHERITED_PREFIXES).some((prefix) =>
            upper.startsWith(prefix),
          )) &&
        !DRIVER_OWNED.has(upper) &&
        !(harness === "claudeAgent" && CLAUDE_DRIVER_OWNED.has(upper))
      );
    });
    const variables: Record<string, string> = {
      ...Object.fromEntries(blanked.map((name) => [name, ""])),
      ...own,
    };
    return {
      environment: [
        ...environment.filter(
          (variable) =>
            variable.name !== API_ACCOUNT_KEY_VARIABLE && !Object.hasOwn(variables, variable.name),
        ),
        ...Object.entries(variables).map(([name, value]) => ({
          name,
          value,
          sensitive: value === launch.token,
        })),
      ],
      config: {
        ...driverConfig,
        ...(harness === "claudeAgent"
          ? { homePath, launchArgs: claudeLaunchArgs(endpoint) }
          : harness === "codex"
            ? {
                homePath,
                launchArgs: codexLaunchArgs(launch),
                shadowHomePath: "",
                setupMode: "existing",
              }
            : // Keeps Pi quiet about not loading a project's own Pi files.
              { launchArgs: "--no-approve" }),
      },
      provider: { id: provider.id, name: provider.name },
      setAccountName: (nextEntry) => {
        accountName = accountNameOf(nextEntry);
      },
    };
  });
