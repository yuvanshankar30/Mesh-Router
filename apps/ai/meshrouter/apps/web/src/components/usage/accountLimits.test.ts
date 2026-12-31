import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@meshrouter/contracts/providerUsageLimits";
import type { LimitAccount } from "@meshrouter/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { accountLimitSections, limitTone, tightestAccountWindow } from "./accountLimits";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const soon = "2026-10-30T15:10:00.000Z";
const later = "2026-11-01T12:00:00.000Z";

const session = (usedPercent: number, resetsAt = soon): ServerProviderUsageWindow => ({
  id: "five_hour",
  kind: "session",
  label: "5-hour",
  usedPercent,
  resetsAt,
  windowDurationMins: 300,
});
const weekly = (usedPercent: number, resetsAt = later): ServerProviderUsageWindow => ({
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent,
  resetsAt,
  windowDurationMins: 7 * 24 * 60,
});

function account(
  key: string,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  options: {
    readonly driver?: string;
    readonly displayName?: string | null;
    readonly email?: string;
    readonly computer?: string;
  } = {},
): LimitAccount {
  return {
    key,
    driver: ProviderDriverKind.make(options.driver ?? "claudeAgent"),
    displayName: options.displayName === undefined ? key : options.displayName,
    email: options.email,
    plan: undefined,
    accentColor: undefined,
    environments: options.computer
      ? [{ environmentId: options.computer as never, label: options.computer }]
      : [],
    sourceLabel: options.computer ? null : "Hub",
    redeem: null,
    limits: { checkedAt: "2026-10-30T11:59:00.000Z", windows: [...windows] },
  };
}

const names = (accounts: ReadonlyArray<LimitAccount>) =>
  accountLimitSections(accounts, now).flatMap((section) => section.accounts.map((row) => row.name));

describe("accountLimitSections", () => {
  it.each([1, 3, 10])("gives each of %i accounts its own 5-hour and weekly window", (count) => {
    const accounts = Array.from({ length: count }, (_, index) =>
      account(`a${String(index).padStart(2, "0")}`, [session(index * 7), weekly(index * 3)]),
    );
    const [section, ...rest] = accountLimitSections(accounts, now);
    expect(rest).toEqual([]);
    expect(section?.label).toBe("Claude");
    expect(
      section?.accounts.map((row) => row.windows.map((w) => [w.kind, w.label, w.remaining])),
    ).toEqual(
      Array.from({ length: count }, (_, index) => [
        ["session", "5-hour", 100 - index * 7],
        ["weekly", "Weekly", 100 - index * 3],
      ]),
    );
  });

  it("names two accounts that are both called Claude by the part of the email before the @", () => {
    expect(
      names([
        account("1", [session(10)], { displayName: "Claude", email: "b@example.com" }),
        account("2", [session(10)], { displayName: "Claude", email: "a@example.com" }),
      ]),
    ).toEqual(["a", "b"]);
  });

  it("tells the same names apart by computer, else by domain", () => {
    expect(
      names([
        account("1", [session(1)], { displayName: null, email: "a@example.com", computer: "den" }),
        account("2", [session(1)], { displayName: null, email: "a@example.org", computer: "lab" }),
      ]),
    ).toEqual(["a · den", "a · lab"]);
    expect(
      names([
        account("1", [session(1)], { displayName: null, email: "a@example.com" }),
        account("2", [session(1)], { displayName: null, email: "a@example.org" }),
      ]),
    ).toEqual(["a · example.com", "a · example.org"]);
  });

  it("keeps the person's own name and never shows a whole address", () => {
    expect(
      names([
        account("1", [session(1)], { displayName: "Work", email: "a@example.com" }),
        account("2", [session(1)], { displayName: "claude-b@example.com" }),
      ]),
    ).toEqual(["claude-b", "Work"]);
  });

  it("keeps a name with an @ in it that is no address", () => {
    expect(
      names([
        account("1", [session(1)], { displayName: "Sam @ Work", email: "a@example.com" }),
        account("2", [session(1)], { displayName: "Sam @ Home", email: "b@example.com" }),
        account("3", [session(1)], { displayName: "@lab" }),
      ]).toSorted(),
    ).toEqual(["@lab", "Sam @ Home", "Sam @ Work"]);
  });

  it("keeps the order of accounts when a reset passes", () => {
    const accounts = [
      account("kim", [weekly(50, "2026-10-30T13:00:00.000Z")]),
      account("alex", [weekly(50, later)]),
    ];
    const order = (at: number) =>
      accountLimitSections(accounts, at)[0]?.accounts.map((row) => row.name);
    expect(order(now)).toEqual(["alex", "kim"]);
    expect(order(Date.parse(later) + 1)).toEqual(["alex", "kim"]);
  });

  it("orders Claude, Codex, then the rest by label", () => {
    const sections = accountLimitSections(
      [
        account("p", [session(1)], { driver: "pi" }),
        account("c", [session(1)], { driver: "codex" }),
        account("a", [session(1)], { driver: "antigravity" }),
        account("k", [session(1)]),
      ],
      now,
    );
    expect(sections.map((section) => section.label)).toEqual([
      "Claude",
      "Codex",
      "Antigravity",
      "Pi",
    ]);
  });

  it("says which window a Claude or Codex account does not report", () => {
    const [section] = accountLimitSections([account("a", [weekly(20)])], now);
    expect(section?.accounts[0]?.windows.map((w) => [w.kind, w.remaining])).toEqual([
      ["session", null],
      ["weekly", 80],
    ]);
  });

  it("leaves a model's own weekly allowance as an extra window", () => {
    const opus = { ...weekly(99), id: "seven_day_opus", label: "7-day Opus" };
    const [section] = accountLimitSections([account("a", [session(1), weekly(2), opus])], now);
    expect(section?.accounts[0]?.windows.map((w) => w.kind)).toEqual([
      "session",
      "weekly",
      "other",
    ]);
    expect(tightestAccountWindow(accountLimitSections([account("a", [opus])], now))).toBeNull();
  });

  it("shows nothing left for 5 hours while the week is used up", () => {
    const [section] = accountLimitSections([account("a", [session(10), weekly(100)])], now);
    expect(section?.accounts[0]?.windows[0]).toMatchObject({ remaining: 0, resetsAt: later });
  });
});

describe("limitTone", () => {
  it("warns at 30 left and errors at 10 left", () => {
    expect([31, 30, 11, 10, 0].map(limitTone)).toEqual([
      "neutral",
      "warning",
      "warning",
      "error",
      "error",
    ]);
  });
});

describe("tightestAccountWindow", () => {
  it("picks the lowest 5-hour or weekly window of any one account", () => {
    const tightest = tightestAccountWindow(
      accountLimitSections(
        [
          account("alex", [session(10), weekly(10)]),
          account("kim", [session(40), weekly(40)]),
          account("sam", [session(64), weekly(95)]),
        ],
        now,
      ),
    );
    expect([tightest?.row.name, tightest?.window.label, tightest?.window.remaining]).toEqual([
      "sam",
      "Weekly",
      5,
    ]);
    expect(tightest?.window.tone).toBe("error");
  });
});
