export type UsageTone = "normal" | "low" | "critical";

/** How worried to look about what is left of a usage limit. */
export function usageTone(remainingPercent: number): UsageTone {
  if (remainingPercent <= 10) return "critical";
  return remainingPercent <= 30 ? "low" : "normal";
}
