import { Platform, useWindowDimensions } from "react-native";

import { resolveComposerTextRole, resolveScaledTextRole } from "../../../lib/appearancePreferences";
import { MAX_TEXT_SCALE, MOBILE_TYPOGRAPHY } from "../../../lib/typography";
import { useAppearancePreferences } from "./AppearancePreferencesProvider";

export interface ScaledTextRole {
  readonly fontSize: number;
  readonly lineHeight: number;
}

/** Avoid CSS-variable subscriptions so palette-only setTheme calls remain native-only. */
export function useScaledTextRole(role: keyof typeof MOBILE_TYPOGRAPHY): ScaledTextRole {
  const { appearance } = useAppearancePreferences();
  return resolveScaledTextRole(role, appearance.baseFontSize);
}

/** How much the system's text size enlarges the app's text, for heights worked out from it. */
export function useTextScale(): number {
  return Math.min(useWindowDimensions().fontScale, MAX_TEXT_SCALE);
}

export function useComposerTextRole(): ScaledTextRole {
  return resolveComposerTextRole(useScaledTextRole("body"), useTextScale(), Platform.OS);
}
