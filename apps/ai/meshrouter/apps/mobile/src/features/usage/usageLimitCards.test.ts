import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@meshrouter/contracts/providerUsageLimits";
import { collectLimitPools, type LimitAccount } from "@meshrouter/shared/usageLimits";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import {
  compareProviderCards,
  shortAccountNames,
  spokenDuration,
  usageLimitCard,
} from "./usageLimitCards";

const now = Date.parse("2026-01-10T12:00:00.000Z");
const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(now + hours * HOUR).toISOString();

const session = (usedPercent: number, hours = 3): ServerProviderUsageWindow => ({
  id: "five_hour",
  kind: "session",
  label: "5-hour",
  usedPercent,
  resetsAt: inHours(hours),
});
const weekly = (usedPercent: number, hours = 52): ServerProviderUsageWindow => ({
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent,
  resetsAt: inHours(hours),
});

const account = (
  displayName: string | null,
  windows: readonly ServerProviderUsageWindow[] = [],
  overrides: Partial<LimitAccount> = {},
): LimitAccount => ({
  key: displayName ?? overrides.email ?? "account",
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName,
  email: undefined,
  plan: undefined,
  accentColor: undefined,
  environments: [],
  sourceLabel: null,
  redeem: null,
  limits: { checkedAt: inHours(0), windows },
  ...overrides,
});

const card = (accounts: readonly LimitAccount[], showUsed = false, at = now) =>
  usageLimitCard(collectLimitPools(accounts, at)[0]!, { now: at, showUsed, resolve: mSource });

const codex = { driver: ProviderDriverKind.make("codex") };
const monthly: ServerProviderUsageWindow = {
  id: "primary",
  kind: "monthly",
  label: "Monthly",
  usedPercent: 60,
  resetsAt: inHours(400),
};

describe("shortAccountNames", () => {
  it.each([
    [["alex@example.com (team)"], [["alex", "team"]]],
    [
      ["Alex", "Alex"],
      [
        ["Alex", "1"],
        ["Alex", "2"],
      ],
    ],
    [
      ["alex@example.com", "alex@example.org"],
      [
        ["alex", "example · 1"],
        ["alex", "example · 2"],
      ],
    ],
    [["Work laptop"], [["Work laptop", null]]],
    [["Studio (Berlin)"], [["Studio", "Berlin"]]],
    [
      ["alex@example.com (team)", "Alex@example.org", "sam@example.com"],
      [
        ["alex", "team · example"],
        ["Alex", "example"],
        ["sam", null],
      ],
    ],
  ])("shortens %j", (names, expected) => {
    expect(
      shortAccountNames(names.map((name) => account(name))).map(({ name, tag }) => [name, tag]),
    ).toEqual(expected);
  });

  it("keeps account numbers stable through reset reordering and avoids real numeric tags", () => {
    const accounts = [
      account("Alex", [], { key: "b" }),
      account("Alex (1)"),
      account("Alex", [], { key: "a" }),
    ];
    expect(shortAccountNames(accounts).map(({ tag }) => tag)).toEqual(["3", "1", "2"]);
  });

  it("keeps the whole address for the account page", () => {
    expect(shortAccountNames([account("alex@example.com (team)")])[0]?.email).toBe(
      "alex@example.com",
    );
    expect(shortAccountNames([account(null, [], { email: "sam@example.com" })])[0]).toEqual({
      name: "sam",
      tag: null,
      email: "sam@example.com",
    });
  });
});

describe("usageLimitCard", () => {
  it("gives a lone account its own two lines, with the reset also at 100%", () => {
    const { accounts } = card([account("alex", [session(0), weekly(38)])]);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.lines).toMatchObject([
      { label: "5-hour", quota: "100% left", percent: 100, reset: "Resets in 3h 0m" },
      { label: "Weekly", quota: "62% left", percent: 62, reset: "Resets in 2d 4h" },
    ]);
    expect(accounts[0]?.lines[1]?.spoken).toBe("alex, Weekly, 62% left, Resets in 2 days 4 hours");
  });

  it.each([1, 3, 8])("keeps %i accounts apart, with no pooled number", (size) => {
    const members = Array.from({ length: size }, (_, index) =>
      account(`user${index}`, [session(index * 10), weekly(index * 5)]),
    );
    const { accounts } = card(members);
    expect(accounts.map((row) => row.lines.map((line) => line.quota))).toEqual(
      members.map((_, index) => [`${100 - index * 10}% left`, `${100 - index * 5}% left`]),
    );
  });

  it("orders accounts by name, so none moves when a reset passes", () => {
    const members = [
      account("sam", [session(50, 1), weekly(10, 2)]),
      account("alex", [session(50, 5), weekly(10, 80)]),
    ];
    const names = (at: number) => card(members, false, at).accounts.map((row) => row.name);
    expect(names(now)).toEqual(["alex", "sam"]);
    expect(names(now + 90 * 60_000)).toEqual(["alex", "sam"]);
  });

  it("tells two equal names apart", () => {
    const { accounts } = card([
      account("alex@example.org", [weekly(10)]),
      account("alex@example.com", [weekly(20)]),
    ]);
    expect(accounts.map((row) => [row.name, row.tag])).toEqual([
      ["alex", "example · 1"],
      ["alex", "example · 2"],
    ]);
    const tagged = card([
      account("alex (work)", [weekly(10)]),
      account("alex (home)", [weekly(20)]),
    ]).accounts;
    expect(tagged.map((row) => row.tag)).toEqual(["home", "work"]);
  });

  it("shows a free plan only what it reports", () => {
    const { accounts } = card([account("lee", [monthly], codex)]);
    expect(accounts[0]?.lines.map((line) => [line.label, line.quota])).toEqual([
      ["Monthly", "40% left"],
    ]);
  });

  it("says which of the two a Claude or Codex account does not report", () => {
    const { accounts } = card([
      account("alex", [weekly(95)]),
      account("kim", []),
      account("sam", [session(5)]),
    ]);
    expect(accounts.map((row) => row.lines.map((line) => [line.label, line.quota]))).toEqual([
      [
        ["5-hour", "No 5-hour limit reported"],
        ["Weekly", "5% left"],
      ],
      [
        ["5-hour", "No 5-hour limit reported"],
        ["Weekly", "No weekly limit reported"],
      ],
      [
        ["5-hour", "95% left"],
        ["Weekly", "No weekly limit reported"],
      ],
    ]);
    expect(accounts[0]?.lines[0]).toMatchObject({ window: null, reset: null });
  });

  it("says nothing about limits another provider does not report", () => {
    const { accounts } = card([
      account("alex", [weekly(10)], { driver: ProviderDriverKind.make("opencode") }),
    ]);
    expect(accounts[0]?.lines.map((line) => line.label)).toEqual(["Weekly"]);
  });

  it("puts a single model's weekly limit after the account's own", () => {
    const scoped = { ...weekly(1), id: "seven_day_opus", label: "Weekly · Opus" };
    const { accounts } = card([account("alex", [scoped, weekly(10), session(10)])]);
    expect(accounts[0]?.lines.map((line) => line.label)).toEqual([
      "5-hour",
      "Weekly",
      "Weekly · Opus",
    ]);
  });

  it("shows nothing left of the five hours once the week is used up", () => {
    const { accounts } = card([account("alex", [session(10), weekly(100)])]);
    expect(accounts[0]?.lines).toMatchObject([
      { quota: "0% left", tone: "critical", reset: "Resets in 2d 4h" },
      { quota: "0% left", tone: "critical", reset: "Resets in 2d 4h" },
    ]);
  });

  it("turns every number around when showing what is used, but not the warning", () => {
    const { accounts } = card([account("alex", [weekly(95)]), account("sam", [weekly(45)])], true);
    expect(accounts.map((row) => row.lines[1])).toMatchObject([
      { quota: "95% used", percent: 95, tone: "critical" },
      { quota: "45% used", percent: 45, tone: "normal" },
    ]);
  });

  it.each([
    [69, "normal"],
    [70, "low"],
    [89, "low"],
    [90, "critical"],
    [100, "critical"],
  ])("with %i%% used is %s", (used, tone) => {
    expect(card([account("alex", [weekly(used)])]).accounts[0]?.lines[1]?.tone).toBe(tone);
  });

  it("keeps a hidden Cursor total for the account's own page", () => {
    const windows = ["autoPercentUsed", "apiPercentUsed", "totalPercentUsed"].map((id, index) => ({
      id,
      kind: "monthly" as const,
      label: id,
      usedPercent: 40 + 10 * index,
    }));
    const { accounts } = card([
      account("alex", windows, { driver: ProviderDriverKind.make("cursor") }),
    ]);
    expect(accounts[0]?.lines.map(({ label }) => label)).toEqual(["Cursor Models", "Other Models"]);
    expect(accounts[0]?.allLines.map(({ label }) => label)).toEqual([
      "Cursor Models",
      "Other Models",
      "Overall",
    ]);
  });
});

it("orders providers Claude, Codex, then the rest by name", () => {
  const cards = [
    { label: "Zeta hub" },
    { driver: "cursor", label: "Cursor" },
    { driver: "codex", label: "Codex" },
    { driver: "claudeAgent", label: "Claude" },
  ];
  expect(cards.sort(compareProviderCards).map((entry) => entry.label)).toEqual([
    "Claude",
    "Codex",
    "Cursor",
    "Zeta hub",
  ]);
});

it("says durations in whole words and leaves out empty units", () => {
  const minutes = [1, 60, 61, 24 * 60, 25 * 60 + 5];
  expect(minutes.map((count) => spokenDuration(count * 60_000, mSource))).toEqual([
    "1 minute",
    "1 hour",
    "1 hour 1 minute",
    "1 day",
    "1 day 1 hour",
  ]);
});
