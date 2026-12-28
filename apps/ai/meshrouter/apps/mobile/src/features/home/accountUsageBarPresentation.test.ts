import { describe, expect, it } from "vite-plus/test";

import { lineLimit } from "../../lib/lineLimit";
import { accountUsageAccessibility, accountUsageBarHeight } from "./accountUsageBarPresentation";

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

  it("grows with large text", () => {
    expect(accountUsageBarHeight(22, 1)).toBe(52);
    expect(accountUsageBarHeight(22, 3)).toBe(82);
    expect([lineLimit(1, 1), lineLimit(1, 3)]).toEqual([1, undefined]);
  });
});
