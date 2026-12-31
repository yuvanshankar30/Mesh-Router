import type { ServerProvider } from "@meshrouter/contracts/server";
import type { ServerSettings } from "@meshrouter/contracts/settings";

import { welcomeAgentState } from "../onboarding/welcomePage.logic";
import { welcomeSetupFor } from "../onboarding/welcomeSetup.logic";
import type { EnvironmentPresentation } from "../state/environments";

type ComputerSettings = Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;

/** Computers that refused the connection, and whether that leaves none to work on. */
export function connectionFailures<
  E extends {
    readonly entry: Pick<EnvironmentPresentation["entry"], "enabled">;
    readonly connection: Pick<EnvironmentPresentation["connection"], "phase">;
  },
>(environments: ReadonlyArray<E>) {
  const failed = environments.filter(
    ({ entry, connection }) => entry.enabled && connection.phase === "error",
  );
  return {
    failed,
    allFailed:
      failed.length > 0 && !environments.some(({ connection }) => connection.phase === "connected"),
  };
}

/**
 * Whether a computer has loaded its agents and none can start a thread. Agents still being checked
 * wait, and a computer with nothing Welcome can set up keeps its usual home screen.
 */
export function noUsableAgent(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: ComputerSettings | null | undefined,
): boolean {
  if (providers === null || providers === undefined) return false;
  let canSetUp = false;
  for (const provider of providers) {
    const state = welcomeAgentState(provider, settings);
    if (state === "ready" || state === "checking") return false;
    if (welcomeSetupFor(provider) !== null) canSetUp = true;
  }
  return canSetUp;
}
