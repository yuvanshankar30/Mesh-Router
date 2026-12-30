import type { ServerProvider } from "@t3tools/contracts/server";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";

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
 * computer, so limits read lately are shown as they are.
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
  return !(now - checkedAt < maxAgeMs);
}
