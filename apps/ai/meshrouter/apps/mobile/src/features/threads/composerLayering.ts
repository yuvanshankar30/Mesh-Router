import { themeColorWithAlpha } from "../../lib/mobileTheme";

/** Clear at the top, past half at the composer's top edge, solid page colour from its bottom edge. */
export function composerFadeStops(color: string, above: number) {
  return [
    `${themeColorWithAlpha(color, 0)} 0px`,
    `${themeColorWithAlpha(color, 0.55)} ${above}px`,
    `${themeColorWithAlpha(color, 1)} 100%`,
  ];
}

/** What the composer draws above itself: its command list, or dictation's level and notes. */
export type ComposerOverlay = "commands" | "voice" | null;

export function composerOverlayKind(
  showsCommandMenu: boolean,
  showsVoice: boolean,
): ComposerOverlay {
  if (showsCommandMenu) return "commands";
  return showsVoice ? "voice" : null;
}

/**
 * How the pill and cards over the composer make room. They sit above the composer's fade, except
 * while the composer floats something over them, and the command list takes the pill's place.
 */
export function composerNeighbors(overlay: ComposerOverlay) {
  return { pillHidden: overlay === "commands", zIndex: overlay === null ? 1 : 0 };
}
