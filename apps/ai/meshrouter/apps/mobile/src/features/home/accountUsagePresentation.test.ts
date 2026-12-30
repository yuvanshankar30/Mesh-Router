import { describe, expect, it } from "vite-plus/test";

import {
  accountDisplayName,
  accountUsageAccessibility,
  accountUsageArc,
} from "./accountUsagePresentation";

describe("account usage button", () => {
  it("reads whose usage it is and how much is used", () => {
    expect(accountUsageAccessibility("Jordan", 41.6)).toEqual({
      accessibilityLabel: "Usage for Jordan",
      accessibilityHint: "Opens usage",
      accessibilityValue: { text: "42% used" },
    });
    expect(accountUsageAccessibility("Jordan", null).accessibilityValue).toEqual({
      text: "No usage data",
    });
  });

  it("names the account from its address", () => {
    expect(accountDisplayName("jordan123@example.com")).toBe("Jordan");
    expect(accountDisplayName("123@example.com")).toBe("123");
  });

  it("draws the header arc only when little is left, and never an empty one", () => {
    expect(accountUsageArc(null)).toBeNull();
    expect(accountUsageArc(69)).toBeNull();
    expect(accountUsageArc(70)).toEqual({ tone: "low", percent: 30 });
    expect(accountUsageArc(90)).toEqual({ tone: "critical", percent: 10 });
    expect(accountUsageArc(104)).toEqual({ tone: "critical", percent: 3 });
  });
});
