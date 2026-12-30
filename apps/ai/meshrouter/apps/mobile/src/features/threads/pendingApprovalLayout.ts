import { LARGE_TEXT_SCALE } from "../../lib/typography";

export const APPROVAL_ANSWER_GAP = 12;
/** Stacked, Deny stands twice as far off as the ways to allow do from each other. */
export const APPROVAL_DENY_GAP = 24;
/** The button's px-6 on both sides, at the app's 14 pt rem. */
const BUTTON_PADDING = 42;

/** Whether Deny and Allow go under each other: large text, or a label wider than half the card. */
export function stacksApprovalAnswers(input: {
  readonly fontScale: number;
  readonly rowWidth: number;
  readonly labelWidths: ReadonlyArray<number>;
}): boolean {
  if (input.fontScale >= LARGE_TEXT_SCALE) return true;
  if (input.rowWidth <= 0) return false;
  const room = (input.rowWidth - APPROVAL_ANSWER_GAP) / 2 - BUTTON_PADDING;
  return input.labelWidths.some((width) => width >= room);
}
