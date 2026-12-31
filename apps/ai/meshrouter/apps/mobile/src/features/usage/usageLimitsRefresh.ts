import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { runAtomCommand } from "@meshrouter/client-runtime/state/runtime";
import { refreshUsageLimits } from "@meshrouter/client-runtime/state/usage";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { serverEnvironment } from "../../state/server";

/**
 * Whether the last finished limits refresh for an environment failed. Not kept
 * alive: the limits view mounts it, and leaving the view forgets old failures.
 */
const limitsRefreshFailedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(false).pipe(Atom.withLabel(`mobile:limits-refresh-failed:${environmentId}`)),
);

export async function refreshEnvironmentLimits(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  /** Who asks, when nobody pressed Refresh: a person who opened the limits, or a timer. */
  automatic?: "opened" | "timer",
): Promise<void> {
  // One refresh runs per environment at a time, so results land in the order
  // they were started and the newest outcome always wins.
  const result = await refreshUsageLimits(
    environmentId,
    () =>
      runAtomCommand(
        registry,
        serverEnvironment.refreshProviders,
        {
          environmentId,
          // Left out for a timer, whose reads the server may put off.
          input: {
            limitsOnly: true,
            ...(automatic === "timer" ? {} : { fresh: automatic === undefined }),
          },
        },
        { reportFailure: false },
      ),
    automatic !== undefined,
    automatic === "timer",
  );
  if (result === undefined) return;
  registry.set(limitsRefreshFailedAtom(environmentId), result._tag === "Failure");
}

// Mounting starts an automatic refresh, which refreshUsageLimits throttles to
// one every few minutes per environment.
const limitsAutoRefreshAtoms = (automatic: "opened" | "timer") =>
  Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      void refreshEnvironmentLimits(get.registry, environmentId, automatic);
    }).pipe(Atom.withLabel(`mobile:limits-auto-refresh:${automatic}:${environmentId}`)),
  );

function splitEnvironmentIds(key: string): EnvironmentId[] {
  return key === "" ? [] : (JSON.parse(key) as string[]).map((id) => EnvironmentId.make(id));
}

/** Keyed by a sorted, JSON-encoded id list so equal selections share one atom. */
const limitsAutoRefreshSetAtoms = (automatic: "opened" | "timer") => {
  const limitsAutoRefreshAtom = limitsAutoRefreshAtoms(automatic);
  return Atom.family((environmentIds: string) =>
    Atom.make((get) => {
      for (const environmentId of splitEnvironmentIds(environmentIds)) {
        get(limitsAutoRefreshAtom(environmentId));
      }
    }),
  );
};

/** Apart, so that opening the limits still reads them while Home shows its usage button. */
export const limitsAutoRefreshSetAtom = {
  opened: limitsAutoRefreshSetAtoms("opened"),
  timer: limitsAutoRefreshSetAtoms("timer"),
};

export const limitsRefreshFailuresAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) =>
    splitEnvironmentIds(environmentIds).filter((environmentId) =>
      get(limitsRefreshFailedAtom(environmentId)),
    ),
  ),
);
