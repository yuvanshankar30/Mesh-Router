import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { shortAccountNames, spokenDuration, usageLimitCard } from "./usageLimitCards";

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

const card = (accounts: readonly LimitAccount[], showUsed = false) =>
  usageLimitCard(collectLimitPools(accounts, now)[0]!, { now, showUsed, resolve: mSource });

describe("shortAccountNames", () => {
  it.each([
    [["alex@example.com (team)"], [["alex", "team"]]],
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
  it("says when a lone account starts again, and nothing at 100%", () => {
    const { windows, accounts } = card([account("alex", [session(0), weekly(38)])]);
    expect(accounts).toHaveLength(1);
    expect(windows).toMatchObject([
      { label: "5-hour", quota: "100% left", percent: 100, reset: null },
      { label: "Weekly", quota: "62% left", percent: 62, reset: "Resets in 2d 4h" },
    ]);
    expect(windows[1]?.spoken).toBe("Claude, alex, Weekly, 62% left, Resets in 2 days 4 hours");
  });

  it("averages several accounts and keeps an empty one visible", () => {
    const { windows, accounts } = card([
      account("alex@example.com (team)", [session(20), weekly(0)]),
      account("sam", [weekly(100)]),
      account("kim", [weekly(0)]),
    ]);
    expect(windows).toMatchObject([
      { quota: "80% left", tone: "normal", reset: "Resets in 3h 0m" },
      {
        quota: "67% left",
        tone: "normal",
        reset: "33% back in 2d 4h",
        spoken: "Claude, Weekly, 67% left, 33% more in 2 days 4 hours",
      },
    ]);
    const rows = new Map(accounts.map((row) => [row.name, row]));
    // A window that an account does not report is left out of its row.
    expect(rows.get("sam")?.windows).toMatchObject([
      { label: "Weekly", percent: 0, tone: "critical" },
    ]);
    expect(rows.get("alex")).toMatchObject({
      spoken: "alex, team, 5-hour 80% left, Weekly 100% left",
      lowest: { id: "five_hour" },
    });
  });

  it("turns every number around when showing what is used, but not the warning", () => {
    const { windows, accounts } = card(
      [account("alex", [weekly(95)]), account("sam", [weekly(45)])],
      true,
    );
    expect(windows).toMatchObject([{ quota: "70% used", percent: 70, tone: "low" }]);
    expect(accounts.map(({ windows }) => windows[0])).toMatchObject([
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
    expect(card([account("alex", [weekly(used)])]).windows[0]?.tone).toBe(tone);
  });

  it("names the pace only when it is off", () => {
    const paced = (used: number) =>
      card([account("alex", [{ ...weekly(used, 84), windowDurationMins: 168 * 60 }])]).windows[0]
        ?.pace;
    expect([paced(20), paced(50), paced(80)]).toEqual(["Under pace", null, "Ahead of pace"]);
  });

  it("lists an account whose only window is hidden for the others", () => {
    const cursor = (name: string, ids: readonly string[]) =>
      account(
        name,
        ids.map((id, index) => ({ id, kind: "monthly", label: id, usedPercent: 10 * index })),
        { driver: ProviderDriverKind.make("cursor") },
      );
    const { windows, accounts } = card([
      cursor("alex", ["autoPercentUsed", "apiPercentUsed"]),
      cursor("sam", ["totalPercentUsed"]),
    ]);
    expect(windows.map(({ label }) => label)).toEqual(["Cursor Models", "Other Models"]);
    expect(accounts.map(({ windows }) => windows.map(({ label }) => label))).toEqual([
      ["Cursor Models", "Other Models"],
      ["Overall"],
    ]);
  });

  it("keeps every window of an account for its own page, and finds the lowest among them", () => {
    const windows = ["autoPercentUsed", "apiPercentUsed", "totalPercentUsed"].map((id, index) => ({
      id,
      kind: "monthly" as const,
      label: id,
      usedPercent: 40 + 10 * index,
    }));
    const { accounts } = card([
      account("alex", windows, { driver: ProviderDriverKind.make("cursor") }),
    ]);
    expect(accounts[0]?.windows.map(({ label }) => label)).toEqual([
      "Cursor Models",
      "Other Models",
    ]);
    expect(accounts[0]?.allWindows.map(({ label }) => label)).toEqual([
      "Cursor Models",
      "Other Models",
      "Overall",
    ]);
    expect(accounts[0]?.lowest?.id).toBe("totalPercentUsed");
  });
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
