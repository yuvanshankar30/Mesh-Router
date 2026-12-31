/**
 * The rules every saved API account follows, whatever a client sent: its own config folder, no
 * launch overrides, and one key variable that is always secret.
 */
import { API_ACCOUNT_KEY_VARIABLE } from "@meshrouter/contracts/apiProvider";
import type {
  ProviderInstanceConfig,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import type { ServerSettings } from "@meshrouter/contracts/settings";
import { getApiProvider, resolveApiProviderEndpoint } from "@meshrouter/shared/apiProviders";
import * as Equal from "effect/Equal";
import type * as Path from "effect/Path";

import { apiHarnessOf, endpointProblemDetail } from "./problems.ts";

export const apiAccountHomePath = (
  path: Path.Path,
  stateDir: string,
  id: ProviderInstanceId,
): string => path.join(stateDir, "api-accounts", id);

/**
 * Where Pi keeps an API account's files. Its own subfolder, so it never replaces the `settings.json`
 * or moves the `commands` Claude Code keeps in the account's folder.
 */
export const apiAccountPiVariables = (path: Path.Path, homePath: string) => ({
  PI_CODING_AGENT_DIR: path.join(homePath, "pi"),
  // Empty means unset: the sessions belong in this account's folder.
  PI_CODING_AGENT_SESSION_DIR: "",
});

/**
 * The variables that say where a saved account keeps its chats, for reading them without a launch.
 * Only Pi's are missing from the saved entry; Claude Code and Codex save theirs as `homePath`.
 */
export const savedApiAccountVariables = (
  path: Path.Path,
  stateDir: string,
  id: ProviderInstanceId,
  entry: ProviderInstanceConfig,
): Readonly<Record<string, string>> =>
  entry.apiProvider !== undefined && apiHarnessOf(entry.driver) === "pi"
    ? apiAccountPiVariables(path, apiAccountHomePath(path, stateDir, id))
    : {};

// These ids are the person's own accounts even before anything is saved for them.
const DEFAULT_ACCOUNT_IDS: ReadonlySet<string> = new Set(["claudeAgent", "codex", "pi"]);

const cleanApiAccount = (
  id: ProviderInstanceId,
  previous: ProviderInstanceConfig | undefined,
  entry: ProviderInstanceConfig,
  homePath: string,
): { readonly entry: ProviderInstanceConfig } | { readonly problem: string } => {
  // An older client drops the field it does not know.
  const apiProvider = entry.apiProvider ?? previous?.apiProvider;
  if (apiProvider === undefined) return { entry };
  if (previous ? previous.apiProvider === undefined : DEFAULT_ACCOUNT_IDS.has(id)) {
    return { problem: "This account already exists. Add the API provider as a new account." };
  }
  const harness = apiHarnessOf(entry.driver);
  if (harness === undefined) {
    return { problem: "An API account runs with Claude Code, Codex or Pi." };
  }
  const resolved = resolveApiProviderEndpoint(apiProvider, harness);
  if (!resolved.ok) {
    const name = getApiProvider(apiProvider.id)?.name ?? apiProvider.id;
    return { problem: endpointProblemDetail(resolved.problem, name, harness) };
  }
  const key = entry.environment?.findLast((variable) => variable.name === API_ACCOUNT_KEY_VARIABLE);
  if (key && typeof key.value !== "string") {
    return { problem: "Type the API key. A secret manager reference can't be used here." };
  }
  const saved: Readonly<Record<string, unknown>> =
    entry.config !== null && typeof entry.config === "object" && !Array.isArray(entry.config)
      ? (entry.config as Readonly<Record<string, unknown>>)
      : {};
  // Another program must never get the last one's command, arguments or folders.
  const config =
    previous && previous.driver !== entry.driver
      ? {
          ...("customModels" in saved ? { customModels: saved.customModels } : {}),
          ...("enabled" in saved ? { enabled: saved.enabled } : {}),
        }
      : saved;
  const { environment: _environment, ...rest } = entry;
  return {
    entry: {
      ...rest,
      // Pi is off until it is turned on, which a person's own account needs and this one does not.
      ...(harness === "pi" ? { enabled: rest.enabled ?? true } : {}),
      apiProvider,
      ...(key ? { environment: [{ ...key, sensitive: true }] } : {}),
      config: {
        ...config,
        // Pi's folder is set through its environment.
        ...(harness === "pi" ? {} : { homePath }),
        launchArgs: "",
        ...(harness === "codex" ? { shadowHomePath: "", setupMode: "existing" } : {}),
      },
    },
  };
};

/** Entries this save left alone are not rechecked, so one odd account can't block other saves. */
export const normalizeApiAccounts = (
  current: ServerSettings,
  next: ServerSettings,
  homePathFor: (id: ProviderInstanceId) => string,
):
  | { readonly settings: ServerSettings }
  | { readonly problem: string; readonly instanceId: ProviderInstanceId } => {
  const providerInstances: Record<string, ProviderInstanceConfig> = { ...next.providerInstances };
  for (const [rawId, entry] of Object.entries(next.providerInstances)) {
    const id = rawId as ProviderInstanceId;
    const previous = current.providerInstances[id];
    if (previous !== undefined && Equal.equals(previous, entry)) continue;
    const cleaned = cleanApiAccount(id, previous, entry, homePathFor(id));
    if ("problem" in cleaned) return { problem: cleaned.problem, instanceId: id };
    providerInstances[id] = cleaned.entry;
  }
  return {
    settings: {
      ...next,
      providerInstances: providerInstances as ServerSettings["providerInstances"],
    },
  };
};
