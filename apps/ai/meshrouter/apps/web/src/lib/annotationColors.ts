import { labelOutline, MARK_COLORS } from "@t3tools/client-runtime/preview/annotation-marks";

export const PRIMARY_COLOR = "var(--primary)";
export const STROKE_COLORS: ReadonlyArray<string> = [PRIMARY_COLOR, ...MARK_COLORS];

export function resolveColor(color: string): string {
  if (color !== PRIMARY_COLOR) return color;
  return (
    getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() || "#2563eb"
  );
}

export const labelColors = (swatch: string) => ({
  color: resolveColor(swatch),
  outline: labelOutline(swatch === PRIMARY_COLOR ? "#000000" : swatch),
});
