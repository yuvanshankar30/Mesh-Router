import { describe, expect, it } from "vite-plus/test";

import { T3_CODE_DARK_THEME_COLORS, T3_CODE_LIGHT_THEME_COLORS } from "./themePalettes.ts";
import { STANDARD_THEME_PREVIEW_COLORS } from "./themePreview.ts";

/** How far apart the red, green and blue parts of a `#rrggbb` colour are. */
function spread(hex: string) {
  const parts = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...parts) - Math.min(...parts);
}

describe.each([
  ["light", T3_CODE_LIGHT_THEME_COLORS],
  ["dark", T3_CODE_DARK_THEME_COLORS],
] as const)("default palette, %s", (appearance, colors) => {
  it.each([
    "focus",
    "accent",
    "accentForeground",
    "update",
    "updateForeground",
    "updateSurface",
    "messageAction",
    "messageActionForeground",
    "messageActionHover",
    "terminalCursor",
    "terminalSelection",
  ] as const)("has no colour in %s", (role) => {
    expect(spread(colors[role])).toBeLessThanOrEqual(12);
  });

  it("has no colour in its preview button", () => {
    expect(spread(STANDARD_THEME_PREVIEW_COLORS[appearance].messageAction)).toBeLessThanOrEqual(12);
  });
});
