import {
  flattenThemeColor,
  themeColorContrastRatio,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import type { SegmentedControlProps } from "./SegmentedControl.types";
import { OLD_THEME_DEFAULT } from "@meshrouter/contracts/legacyNames";

// UIKit draws this (tertiarySystemFill) over a segmented control's own background.
const UIKIT_TRACK_FILL = {
  light: { color: [118, 118, 128], alpha: 0.12 },
  dark: { color: [118, 118, 128], alpha: 0.24 },
} as const;

/** The background to give UIKit's control so that its track ends up as `trackColor`. */
export function nativeSegmentedTrackColor(trackColor: string, appearance: MobileThemeAppearance) {
  const { color, alpha } = UIKIT_TRACK_FILL[appearance];
  if (!/^#[\da-f]{6}$/i.test(trackColor)) return trackColor;
  const channels = color.map((fill, index) => {
    const wanted = Number.parseInt(trackColor.slice(1 + index * 2, 3 + index * 2), 16);
    const under = Math.round((wanted - fill * alpha) / (1 - alpha));
    return Math.max(0, Math.min(255, under)).toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

export function segmentedControlColors(
  colors: MobileThemeVariables,
  appearance: MobileThemeAppearance,
  variant: SegmentedControlProps<string>["variant"],
  platform: string,
  themeId: MobileThemeId,
) {
  const dark = appearance === "dark";
  const card = variant === "card";
  if (!card && platform === "ios") {
    const trackColor = flattenThemeColor(colors["--color-secondary"], colors["--color-screen"]);
    // The chosen part is the lighter one in both appearances, as on Apple's own control.
    const selectedColor = dark
      ? flattenThemeColor(themeColorWithAlpha(colors["--color-foreground"], 0.18), trackColor)
      : colors["--color-screen"];
    return {
      trackColor,
      selectedColor,
      selectedTextColor: themeColorWithContrast(colors["--color-foreground"], selectedColor),
      mutedColor: themeColorWithContrast(colors["--color-foreground-muted"], trackColor),
    };
  }
  const accent =
    colors[themeId === "material-you" ? "--color-primary" : "--color-prominent-action"];
  const trackColor = card
    ? dark
      ? colors["--color-screen"]
      : flattenThemeColor(
          themeColorWithAlpha(colors["--color-foreground"], 0.07),
          colors["--color-grouped-card"],
        )
    : flattenThemeColor(themeColorWithAlpha(accent, dark ? 0.1 : 0.07), colors["--color-screen"]);
  let selectedColor = colors["--color-secondary"];
  if (card && !dark) selectedColor = colors["--color-screen"];
  if (dark && (!card || themeId === OLD_THEME_DEFAULT)) {
    selectedColor = flattenThemeColor(themeColorWithAlpha(accent, 0.32), colors["--color-screen"]);
  }
  let selectedTextColor =
    colors[!card && dark ? "--color-foreground" : "--color-secondary-foreground"];
  if (!card && !dark && platform === "android") {
    const selection = colors["--color-thread-selected"];
    if (
      themeColorContrastRatio(selection, trackColor) >
      themeColorContrastRatio(selectedColor, trackColor)
    ) {
      selectedColor = selection;
      selectedTextColor = colors["--color-thread-selected-foreground"];
    }
  }
  return {
    trackColor,
    selectedColor,
    selectedTextColor: themeColorWithContrast(selectedTextColor, selectedColor),
    mutedColor: themeColorWithContrast(
      colors["--color-foreground-muted"],
      trackColor,
      dark && !card ? 7 : 4.5,
    ),
  };
}
