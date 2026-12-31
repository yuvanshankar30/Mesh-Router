import { OLD_THEME_DEFAULT } from "@meshrouter/contracts/legacyNames";
import { expect, it } from "vite-plus/test";

import {
  flattenThemeColor,
  getMobileThemeVariables,
  themeColorContrastRatio,
} from "../../lib/mobileTheme";
import { nativeSegmentedTrackColor, segmentedControlColors } from "./segmentedControlColors";

it.each([
  ["light", "rgba(118, 118, 128, 0.12)"],
  ["dark", "rgba(118, 118, 128, 0.24)"],
] as const)("keeps the %s track on the secondary color under UIKit's own fill", (scheme, fill) => {
  const colors = getMobileThemeVariables(OLD_THEME_DEFAULT, scheme);
  const { trackColor, selectedColor, selectedTextColor } = segmentedControlColors(
    colors,
    scheme,
    undefined,
    "ios",
    OLD_THEME_DEFAULT,
  );
  expect(trackColor).toBe(colors["--color-secondary"]);
  expect(selectedColor).toBe(scheme === "light" ? colors["--color-screen"] : "#505050");
  expect(themeColorContrastRatio(selectedTextColor, selectedColor)).toBeGreaterThanOrEqual(4.5);
  expect(flattenThemeColor(fill, nativeSegmentedTrackColor(trackColor, scheme))).toBe(trackColor);
});
