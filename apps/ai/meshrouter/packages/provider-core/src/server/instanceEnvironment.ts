import {
  API_ACCOUNT_KEY_VARIABLE,
  API_ACCOUNT_MARKER_VARIABLE,
} from "@meshrouter/contracts/apiProvider";
import { deleteEnv, envNamesOf } from "@meshrouter/contracts/envNames";
import type { ProviderInstanceEnvironment } from "@meshrouter/contracts/providerInstance";
import { stripAppImageRuntimeEnv } from "@meshrouter/shared/appImageRuntimeEnv";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import { vendorCliInstallDirectories } from "@meshrouter/shared/vendorCliInstall";
import * as Effect from "effect/Effect";

import { expandHomeVariable } from "./pathExpansion.ts";

/**
 * Appends the vendor CLI install folders after PATH's own entries, so a CLI MeshRouter just installed
 * resolves by name without a restart and never shadows the user's copy. A PATH-less env stays so.
 * Only for envs that run those CLIs. `installEnv` locates the folders when `env` is an overlay.
 */
export const withVendorCliInstallPath = Effect.fnUntraced(function* (
  env: NodeJS.ProcessEnv,
  installEnv: NodeJS.ProcessEnv = env,
) {
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  const key = windows
    ? Object.keys(env).findLast((name) => name.toUpperCase() === "PATH")
    : "PATH" in env
      ? "PATH"
      : undefined;
  const current = key === undefined ? undefined : env[key];
  if (key === undefined || current === undefined) return env;
  const delimiter = windows ? ";" : ":";
  const normalize = (entry: string) => {
    const trimmed = entry.replace(/[\\/]+$/u, "");
    return windows ? trimmed.toLowerCase() : trimmed;
  };
  const present = new Set(current.split(delimiter).map(normalize));
  const missing = vendorCliInstallDirectories({
    platform,
    home: yield* HostProcess.HomeDirectory,
    env: installEnv,
  }).filter((directory) => !present.has(normalize(directory)));
  if (missing.length === 0) return env;
  return { ...env, [key]: [current, ...missing].join(delimiter) };
});

// Windows reads names without regard to case.
const withoutVariables = (
  env: NodeJS.ProcessEnv,
  ...variables: ReadonlyArray<string>
): NodeJS.ProcessEnv => {
  const names = Object.keys(env).filter((name) => variables.includes(name.toUpperCase()));
  if (names.length === 0) return env;
  const next = { ...env };
  for (const name of names) delete next[name];
  return next;
};

export const mergeProviderInstanceEnvironment = Effect.fn(function* (
  environment: ProviderInstanceEnvironment | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
) {
  // Commands the agent runs inherit this env; the AppImage mount's libraries would shadow the system's.
  // An API account's key is for the server's own bridge; no child process gets it. Its marker
  // marks only that account, so one inherited from the server's own shell must not.
  const hostEnv = withoutVariables(
    stripAppImageRuntimeEnv(baseEnv),
    API_ACCOUNT_KEY_VARIABLE,
    API_ACCOUNT_MARKER_VARIABLE,
  );
  if (!environment || environment.length === 0) {
    return hostEnv;
  }

  const home = yield* HostProcess.HomeDirectory;
  const windows = (yield* HostProcess.Platform) === "win32";
  const next: NodeJS.ProcessEnv = { ...hostEnv };
  for (const variable of environment) {
    // Windows reads names without regard to case, and a child gets the first spelling in sort
    // order. Upper case sorts first, so the configured value wins even where a spawn merges the
    // parent environment back in.
    const name = windows ? variable.name.toUpperCase() : variable.name;
    if (windows) {
      for (const inherited of Object.keys(next)) {
        if (inherited.toUpperCase() === name) delete next[inherited];
      }
    }
    // An unresolved secret reference carries no value (the registry resolves it for the
    // provider), and an inherited value of the same name must not stand in for it.
    if (typeof variable.value !== "string") deleteEnv(next, name);
    else {
      // One of MeshRouter's own settings may be saved under its old name.
      const value = expandHomeVariable(name, variable.value, home);
      for (const spelling of envNamesOf(name)) next[spelling] = value;
    }
  }
  return withoutVariables(next, API_ACCOUNT_KEY_VARIABLE);
});
