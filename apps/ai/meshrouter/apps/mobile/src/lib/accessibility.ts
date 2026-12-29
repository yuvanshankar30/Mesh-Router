import { LARGE_TEXT_SCALE } from "./typography";

/**
 * Accessibility attributes for status dots: exposes a VoiceOver label when standalone,
 * and hides purely decorative dots whose status is already spoken by the surrounding row.
 */
export function statusDotAccessibilityProps(accessibilityLabel: string | undefined) {
  return accessibilityLabel !== undefined
    ? ({ accessible: true, accessibilityLabel } as const)
    : ({
        accessibilityElementsHidden: true,
        importantForAccessibility: "no-hide-descendants",
      } as const);
}

/** Clamps single-line list row copy only below accessibility text sizes so AX5 never clips. */
export function listRowLineLimit(oneLine: boolean | undefined, fontScale: number): 1 | undefined {
  return oneLine && fontScale < LARGE_TEXT_SCALE ? 1 : undefined;
}
