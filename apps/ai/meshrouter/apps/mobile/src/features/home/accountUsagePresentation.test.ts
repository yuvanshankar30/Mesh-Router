import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import { collectLimitPools, type LimitAccount } from "@meshrouter/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  accountDisplayName,
  accountUsageAccessibility,
  accountUsageArc,
  lowestAccountLimit,
} from "./accountUsagePresentation";

describe("account usage button", () => {
  it("reads which account is closest to a limit", () => {
    const limit = { name: "alex", label: "Weekly", remaining: 5 };
    expect(accountUsageAccessibility("Jordan", limit, false)).toEqual({
      accessibilityLabel: "Usage for Jordan",
      accessibilityHint: "Opens usage",
      accessibilityValue: { text: "alex, Weekly, 5% left" },
    });
    expect(accountUsageAccessibility("Jordan", limit, true).accessibilityValue).toEqual({
      text: "alex, Weekly, 95% used",
    });
    expect(accountUsageAccessibility("Jordan", null, false).accessibilityValue).toEqual({
      text: "No usage data",
    });
  });

  it("takes the least left of any one account, not the total of them", () => {
    const account = (name: string, sessionUsed: number, weeklyUsed: number): LimitAccount => ({
      key: name,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: name,
      email: undefined,
      plan: undefined,
      accentColor: undefined,
      environments: [],
      sourceLabel: null,
      redeem: null,
      limits: {
        checkedAt: "2026-01-10T11:00:00.000Z",
        windows: [
          { id: "five_hour", kind: "session", label: "5-hour", usedPercent: sessionUsed },
          { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: weeklyUsed },
          { id: "seven_day_opus", kind: "weekly", label: "Weekly · Opus", usedPercent: 100 },
        ],
      },
    });
    const pools = collectLimitPools(
      [account("sam", 0, 0), account("alex", 10, 95)],
      Date.parse("2026-01-10T12:00:00.000Z"),
    );
    // The used-up week leaves no session either; a single model's limit does not count.
    expect(lowestAccountLimit(pools)).toMatchObject({ name: "alex", remaining: 5 });
    expect(lowestAccountLimit([])).toBeNull();
  });

  it("names the account from its address", () => {
    expect(accountDisplayName("jordan123@example.com")).toBe("Jordan");
    expect(accountDisplayName("123@example.com")).toBe("123");
  });

  it("draws the header arc only when little is left, and never an empty one", () => {
    expect(accountUsageArc(null)).toBeNull();
    expect(accountUsageArc(31)).toBeNull();
    expect(accountUsageArc(30)).toEqual({ tone: "low", percent: 30 });
    expect(accountUsageArc(10)).toEqual({ tone: "critical", percent: 10 });
    expect(accountUsageArc(0)).toEqual({ tone: "critical", percent: 3 });
  });
});
