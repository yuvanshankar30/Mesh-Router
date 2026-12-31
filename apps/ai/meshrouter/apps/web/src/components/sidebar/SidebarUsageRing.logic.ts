import type { ServerProvider } from "@meshrouter/contracts/server";

const CLOCK_DRIFT_MS = 60_000;

/**
 * Whether a computer's last known limits are worth reading again. A read starts programs on that
 * computer, so limits read lately are shown as they are. A time in the future comes from a computer
 * whose clock runs ahead and says nothing about the age.
 */
export function limitsAreOld(
  providers: ReadonlyArray<
    Pick<ServerProvider, "enabled"> & {
      readonly usageLimits?:
        | { readonly checkedAt: string; readonly windows: ReadonlyArray<unknown> }
        | undefined;
    }
  >,
  now: number,
  maxAgeMs: number,
  sources: ReadonlyArray<{
    readonly checkedAt: string;
    readonly accounts: ReadonlyArray<unknown>;
    readonly quotaAccounts?: ReadonlyArray<unknown> | undefined;
  }> = [],
): boolean {
  const read = [
    ...providers.flatMap((provider) =>
      provider.enabled && provider.usageLimits
        ? [
            {
              checkedAt: provider.usageLimits.checkedAt,
              shows: provider.usageLimits.windows.length > 0,
            },
          ]
        : [],
    ),
    ...sources.map((source) => ({
      checkedAt: source.checkedAt,
      shows: source.accounts.length > 0 || (source.quotaAccounts?.length ?? 0) > 0,
    })),
  ];
  if (read.length === 0) return true;
  // An account with no allowance to show keeps its first answer, so it ages nothing by itself.
  const shown = read.filter((entry) => entry.shows);
  const checkedAt =
    shown.length > 0
      ? Math.min(...shown.map((entry) => Date.parse(entry.checkedAt)))
      : Math.max(...read.map((entry) => Date.parse(entry.checkedAt)));
  const age = now - checkedAt;
  return !(age >= -CLOCK_DRIFT_MS && age < maxAgeMs);
}

/**
 * Runs `refresh` once the page has settled and every `everyMs` from then on, and at once when the
 * page shows again. `connectionsChanged` says that the set of connected computers is another one:
 * an unsteady computer neither starts the wait again nor holds back the others.
 */
export function limitsRefreshSchedule(refresh: () => void, settleMs: number, everyMs: number) {
  let settled = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const settling = setTimeout(() => {
    settled = true;
    refresh();
    timer = setInterval(refresh, everyMs);
    document.addEventListener("visibilitychange", refresh);
  }, settleMs);
  return {
    connectionsChanged: () => {
      if (settled) refresh();
    },
    stop: () => {
      clearTimeout(settling);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    },
  };
}
