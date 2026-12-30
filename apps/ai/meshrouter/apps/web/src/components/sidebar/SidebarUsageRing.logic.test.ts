import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { limitsAreOld, limitsRefreshSchedule, windowUsageSummary } from "./SidebarUsageRing.logic";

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

describe("limitsAreOld", () => {
  const now = Date.parse("2026-12-30T12:00:00Z");
  const read = (checkedAt: string, windows: ReadonlyArray<unknown> = [{}], enabled = true) => ({
    enabled,
    usageLimits: { checkedAt, windows },
  });
  const old = (providers: Parameters<typeof limitsAreOld>[0]) =>
    limitsAreOld(providers, now, 4 * 60_000);

  it("leaves limits read lately alone", () => {
    expect(old([read("2026-12-30T11:58:00Z"), read("2026-12-30T11:59:00Z")])).toBe(false);
  });

  it("reads again when any shown account is old or nothing was ever read", () => {
    expect(old([read("2026-12-30T11:59:00Z"), read("2026-12-30T11:00:00Z")])).toBe(true);
    expect(old([{ enabled: true }])).toBe(true);
  });

  it("does not trust a computer whose clock runs ahead", () => {
    expect(old([read("2026-12-30T12:00:20Z")])).toBe(false);
    expect(old([read("2026-12-30T12:30:00Z")])).toBe(true);
  });

  it("is not aged by an account that shows nothing or is turned off", () => {
    expect(
      old([
        read("2026-12-30T11:59:00Z"),
        read("2026-12-01T00:00:00Z", []),
        read("2026-12-01T00:00:00Z", [{}], false),
      ]),
    ).toBe(false);
    expect(old([read("2026-12-30T11:59:00Z", [])])).toBe(false);
    expect(old([read("2026-12-30T11:00:00Z", [])])).toBe(true);
  });
});

describe("limitsRefreshSchedule", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("settles once, however often a computer drops and returns", () => {
    vi.useFakeTimers();
    vi.stubGlobal("document", new EventTarget());
    const refresh = vi.fn();
    const schedule = limitsRefreshSchedule(refresh, 20_000, 300_000);
    vi.advanceTimersByTime(15_000);
    schedule.connectionsChanged();
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    schedule.connectionsChanged();
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(300_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(4);
    schedule.stop();
    vi.advanceTimersByTime(600_000);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(4);
  });
});
