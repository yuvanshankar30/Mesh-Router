import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";

type MemberWindow = LimitPoolWindow["members"][number]["window"];

/**
 * The soonest reset of a window and how many of its accounts are out of allowance.
 */
export function windowUsageSummary(
  window: Pick<LimitPoolWindow, "members" | "resets">,
): {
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
