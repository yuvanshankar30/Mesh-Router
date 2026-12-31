import { labelOutline, MARK_COLORS } from "@meshrouter/client-runtime/preview/annotation-marks";

export const PRIMARY_COLOR = "var(--primary)";
export const STROKE_COLORS: ReadonlyArray<string> = [PRIMARY_COLOR, ...MARK_COLORS];

export function resolveColor(color: string): string {
  if (color !== PRIMARY_COLOR) return color;
  return (
    getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() || "#18181b"
  );
}

export function labelColors(swatch: string) {
  const color = resolveColor(swatch);
  if (swatch !== PRIMARY_COLOR) return { color, outline: labelOutline(swatch) };
  // The default dark accent is near white, so its label needs the dark outline.
  const root = document.documentElement;
  const pale = root.classList.contains("dark") && root.dataset.themeId === undefined;
  return { color, outline: labelOutline(pale ? "#ffffff" : "#000000") };
}
