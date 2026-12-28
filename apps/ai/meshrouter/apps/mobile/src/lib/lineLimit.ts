import { LARGE_TEXT_SCALE } from "./typography";

/** `numberOfLines` for a label that is kept short only at ordinary text sizes. */
export function lineLimit(limit: number, fontScale: number): number | undefined {
  return fontScale >= LARGE_TEXT_SCALE ? undefined : limit;
}
