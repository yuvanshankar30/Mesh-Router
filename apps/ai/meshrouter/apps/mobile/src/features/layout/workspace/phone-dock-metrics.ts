export const TAB_ROW_HEIGHT = 44;
/** How far above the tabs a page without the start field fades into its own colour. */
export const TAB_FADE_HEIGHT = 56;
export const START_FIELD_HEIGHT = 56;
const START_FIELD_GAP = 11;
const FADE_ABOVE_FIELD = 33;
const LIST_GAP = 24;
const SIDE_MARGIN = 16;

/** Heights are measured up from the screen's bottom edge. */
export interface PhoneDockMetrics {
  readonly tabBottom: number;
  readonly tabPitch: number;
  readonly pillWidth: number;
  readonly startBottom: number;
  readonly startTop: number;
  /** The page colour fades in from here down to `fadeSolid`, and is solid below it. */
  readonly fadeTop: number;
  readonly fadeSolid: number;
  /** Bottom padding that lets a list's last row clear the start field. */
  readonly listPadding: number;
}

/** `bottomInset` is the raw safe area: the shell reports 0 to the screens inside it. */
export function phoneDockMetrics(input: {
  readonly width: number;
  readonly bottomInset: number;
  readonly tabCount: number;
}): PhoneDockMetrics {
  const tabBottom = Math.max(input.bottomInset - 4, 8);
  const tabPitch = Math.min(80, (input.width - SIDE_MARGIN * 2) / Math.max(input.tabCount, 1));
  const startBottom = tabBottom + TAB_ROW_HEIGHT + START_FIELD_GAP;
  const startTop = startBottom + START_FIELD_HEIGHT;
  return {
    tabBottom,
    tabPitch,
    pillWidth: Math.min(68, tabPitch - 6),
    startBottom,
    startTop,
    fadeTop: startTop + FADE_ABOVE_FIELD,
    fadeSolid: startBottom,
    listPadding: startTop + LIST_GAP,
  };
}
