import { describe, expect, it } from "vite-plus/test";

import { lineLimit } from "../../lib/lineLimit";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import {
  accountUsageAccessibility,
  accountUsageBarHeight,
  accountUsagePercentText,
  showsAccountUsageBar,
} from "./accountUsageBarPresentation";

describe("account usage bar", () => {
  it("reads whose usage it is and how much the ring shows", () => {
    expect(accountUsageAccessibility("Jordan", 41.6)).toEqual({
      accessibilityLabel: "Usage for Jordan",
      accessibilityHint: "Opens usage",
      accessibilityValue: { text: "42% used" },
    });
    expect(accountUsageAccessibility("Jordan", null).accessibilityValue).toEqual({
      text: "No usage data",
    });
  });

  it("shows the rounded percent beside the ring", () => {
    expect(accountUsagePercentText(62.6)).toBe("63%");
    expect(accountUsagePercentText(0)).toBe("0%");
  });

  it("hides the bar at large text unless usage is high", () => {
    expect(showsAccountUsageBar(null, 1.49)).toBe(true);
    expect(showsAccountUsageBar(12, 1.49)).toBe(true);
    expect(showsAccountUsageBar(null, LARGE_TEXT_SCALE)).toBe(false);
    expect(showsAccountUsageBar(79.9, LARGE_TEXT_SCALE)).toBe(false);
    expect(showsAccountUsageBar(80, LARGE_TEXT_SCALE)).toBe(true);
  });

  it("grows with large text", () => {
    expect(accountUsageBarHeight(22, 1)).toBe(52);
    expect(accountUsageBarHeight(22, 3)).toBe(82);
    expect([lineLimit(1, 1), lineLimit(1, 3)]).toEqual([1, undefined]);
  });
});
