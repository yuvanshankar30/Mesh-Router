import { OLD_THEME_DEFAULT, OLD_THEME_ROSE } from "@meshrouter/contracts/legacyNames";
import { describe, expect, it } from "vite-plus/test";

import {
  BUILT_IN_THEME_IDS,
  savedThemeId,
  shownThemeId,
  DEFAULT_DARK_THEME_COLORS,
  DEFAULT_LIGHT_THEME_COLORS,
  themeAttribute,
} from "./themePalettes.ts";
import { STANDARD_THEME_PREVIEW_COLORS } from "./themePreview.ts";

describe("theme names", () => {
  it("are new where people see them and stay as they were where they are saved", () => {
    expect(BUILT_IN_THEME_IDS).toContain(OLD_THEME_ROSE);
    expect(shownThemeId(OLD_THEME_ROSE)).toBe("rose");
    expect(shownThemeId(OLD_THEME_DEFAULT)).toBe("meshrouter");
    expect(savedThemeId("rose", [])).toBe(OLD_THEME_ROSE);
    expect(savedThemeId(OLD_THEME_ROSE, [])).toBe(OLD_THEME_ROSE);
    expect(savedThemeId("ocean", [])).toBe("ocean");
  });

  it("leave a person's own theme called rose alone", () => {
    expect(savedThemeId("rose", ["rose"])).toBe("rose");
    expect(themeAttribute("rose")).not.toBe(themeAttribute(OLD_THEME_ROSE));
  });
});

/** How far apart the red, green and blue parts of a `#rrggbb` colour are. */
function spread(hex: string) {
  const parts = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...parts) - Math.min(...parts);
}

describe.each([
  ["light", DEFAULT_LIGHT_THEME_COLORS],
  ["dark", DEFAULT_DARK_THEME_COLORS],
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
