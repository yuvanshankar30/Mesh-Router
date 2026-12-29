import { describe, expect, it } from "vite-plus/test";

import { windowUsageSummary } from "./SidebarUsageRing.logic";

const window = (usedPercent: number, resetsAt: string) => ({
  usedPercent,
  resetsAt,
});

const member = (id: string, usedPercent: number, resetsAt: string) => ({
  account: { key: id },
  window: window(usedPercent, resetsAt),
  refillPercent: 0,
});

describe("windowUsageSummary", () => {
  it("uses the soonest reset and counts accounts at 100%", () => {
    const first = member("a", 100, "2026-12-26T14:00:00Z");
    const second = member("b", 40, "2026-12-26T15:00:00Z");
    const window = {
      members: [first, second],
      resets: [
        { member: second, at: 2000, restoresPercent: 60 },
        { member: first, at: 1000, restoresPercent: 100 },
      ],
    } as unknown as Parameters<typeof windowUsageSummary>[0];

    expect(windowUsageSummary(window)).toEqual({
      out: 1,
      total: 2,
      resetWindow: first.window,
    });
  });

  it("leaves the reset empty and the count at zero when no account is out", () => {
    const only = member("a", 30, "2026-12-26T14:00:00Z");
    const window = { members: [only], resets: [] } as unknown as Parameters<
      typeof windowUsageSummary
    >[0];

    expect(windowUsageSummary(window)).toEqual({
      out: 0,
      total: 1,
      resetWindow: null,
    });
  });
});
