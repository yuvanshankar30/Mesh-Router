import { describe, expect, it } from "vite-plus/test";

import { limitsAreOld } from "./SidebarUsageRing.logic";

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

  it("counts a hub's reading when only hub accounts have limits", () => {
    const hub = (checkedAt: string) => ({ checkedAt, accounts: [{}] });
    expect(limitsAreOld([{ enabled: true }], now, 4 * 60_000, [hub("2026-12-30T11:59:00Z")])).toBe(
      false,
    );
    expect(limitsAreOld([], now, 4 * 60_000, [hub("2026-12-30T11:00:00Z")])).toBe(true);
    expect(
      limitsAreOld([read("2026-12-30T11:59:00Z")], now, 4 * 60_000, [hub("2026-12-30T11:00:00Z")]),
    ).toBe(true);
  });
});
