import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { refreshEnvironmentLimits } from "../features/usage/usageLimitsRefresh";
import { isAppActive, subscribeAppState } from "../lib/appState";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentPresentations } from "../state/presentation";
import { environmentShell } from "../state/shell";
import { installGatedSubscriptionUsageRefresh } from "./subscriptionUsageWidgetGate";
import { subscriptionUsageWidgetPresence } from "./subscriptionUsageWidgetPresence";

// A shell that failed never goes live, and its environment still needs fresh quotas.
const shellSettledAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const shell = get(environmentShell.stateValueAtom(environmentId));
    return shell.status === "live" || Option.isSome(shell.error);
  }),
);

/**
 * Connected environments whose thread list has loaded. A refresh re-probes every provider on
 * the host, so on a cold start it waits until it cannot compete with the thread list.
 */
const refreshableEnvironmentsAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)]
    .filter(
      ([environmentId, presentation]) =>
        presentation.connection.phase === "connected" && get(shellSettledAtom(environmentId)),
    )
    .map(([environmentId]) => environmentId),
);

/**
 * App-lifetime worker that keeps provider quotas fresh for the usage widget:
 * on resume, on every connection change, and on a fixed interval while active
 * and a SubscriptionUsage home-screen widget is installed.
 */
export function installSubscriptionUsageRefresh(): () => void {
  return installGatedSubscriptionUsageRefresh({
    isAppActive,
    isCatalogReady: () => appAtomRegistry.get(environmentCatalog.catalogValueAtom).isReady,
    getRefreshableEnvironments: () => appAtomRegistry.get(refreshableEnvironmentsAtom),
    // Shared with the Usage page's own refresh: one at a time, and throttled.
    refreshEnvironment: (environmentId: EnvironmentId) =>
      refreshEnvironmentLimits(appAtomRegistry, environmentId, { automatic: true }),
    subscribeCatalog: (onChange) =>
      appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, onChange),
    subscribeEnvironments: (onChange) =>
      appAtomRegistry.subscribe(refreshableEnvironmentsAtom, onChange, { immediate: true }),
    subscribeAppState,
    widgetPresence: subscriptionUsageWidgetPresence,
  });
}
