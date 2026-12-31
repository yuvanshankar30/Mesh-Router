import { describe, expect, it } from "vite-plus/test";

import { listRowLineLimit, statusDotAccessibilityProps } from "./accessibility";
import { lineLimit } from "./lineLimit";
import { LARGE_TEXT_SCALE } from "./typography";

describe("accessibility helpers (#39)", () => {
  it("hides decorative status dots and exposes explicit VoiceOver labels", () => {
    expect(statusDotAccessibilityProps(undefined)).toEqual({
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    });
    expect(statusDotAccessibilityProps("Offline")).toEqual({
      accessible: true,
      accessibilityLabel: "Offline",
    });
  });

  it("unclamps oneLine list rows and lineLimit text at accessibility text sizes", () => {
    expect(listRowLineLimit(true, 1)).toBe(1);
    expect(listRowLineLimit(true, LARGE_TEXT_SCALE)).toBeUndefined();
    expect(listRowLineLimit(false, 1)).toBeUndefined();
    expect(lineLimit(1, 1)).toBe(1);
    expect(lineLimit(1, LARGE_TEXT_SCALE)).toBeUndefined();
  });
});
