import type { ServerProvider } from "@t3tools/contracts/server";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";

const CLOCK_DRIFT_MS = 60_000;

type MemberWindow = LimitPoolWindow["members"][number]["window"];

/**
 * The soonest reset of a window and how many of its accounts are out of allowance.
 */
export function windowUsageSummary(window: Pick<LimitPoolWindow, "members" | "resets">): {
  readonly out: number;
  readonly total: number;
  readonly resetWindow: MemberWindow | null;
} {
  const soonest = window.resets.reduce<LimitPoolWindow["resets"][number] | undefined>(
    (earliest, candidate) =>
      earliest === undefined || candidate.at < earliest.at ? candidate : earliest,
    undefined,
  );
  return {
    out: window.members.filter((member) => member.window.usedPercent >= 100).length,
    total: window.members.length,
    resetWindow: soonest?.member.window ?? null,
  };
}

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
): boolean {
  const read = providers.flatMap((provider) =>
    provider.enabled && provider.usageLimits ? [provider.usageLimits] : [],
  );
  if (read.length === 0) return true;
  // An account with no allowance to show keeps its first answer, so it ages nothing by itself.
  const shown = read.filter((limits) => limits.windows.length > 0);
  const checkedAt =
    shown.length > 0
      ? Math.min(...shown.map((limits) => Date.parse(limits.checkedAt)))
      : Math.max(...read.map((limits) => Date.parse(limits.checkedAt)));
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
