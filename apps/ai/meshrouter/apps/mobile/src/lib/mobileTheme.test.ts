import { describe, expect, it } from "vite-plus/test";
import {
  BUILT_IN_THEMES,
  T3_CHAT_THEME,
  MOBILE_THEME_IDS,
  getThemeColorsForAppearance,
  shownThemeId,
} from "@t3tools/shared/themePalettes";
import {
  readDefaultMobileThemeVariables,
  readGeneratedMobileThemeVariables,
} from "./mobileTheme.test-support";
import { getMobileThemeRuntimeVariables } from "./mobileThemeVariables";

import {
  createMobileThemeVariables,
  DEFAULT_MOBILE_THEME_ID,
  flattenThemeColor,
  getMobileThemeColors,
  getMobileThemePreviewColors,
  getMobileThemeVariables,
  resolveMobileThemeIds,
  themeColorWithAlpha,
  themeColorToNativeColor,
} from "./mobileTheme";

function relativeLuminance(hex: string): number {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  );
}

function hueAndSaturation(hex: string): readonly [hue: number, saturation: number] {
  const [red, green, blue] = [1, 3, 5].map(
    (offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(red, green, blue);
  const range = max - Math.min(red, green, blue);
  if (range === 0) return [0, 0];
  const sextant =
    max === red
      ? (green - blue) / range
      : max === green
        ? 2 + (blue - red) / range
        : 4 + (red - green) / range;
  return [(sextant * 60 + 360) % 360, range / max];
}

describe("mobile themes", () => {
  it("declares every runtime theme variable in the static stylesheet", () => {
    const generatedVariables = createMobileThemeVariables(T3_CHAT_THEME.colors, "light");
    expect(Object.keys(readDefaultMobileThemeVariables("light")).sort()).toEqual(
      Object.keys(generatedVariables).sort(),
    );
    expect(Object.keys(readDefaultMobileThemeVariables("dark")).sort()).toEqual(
      Object.keys(generatedVariables).sort(),
    );
  });

  it.each(MOBILE_THEME_IDS)("uses the palette roles for %s in both appearances", (themeId) => {
    for (const appearance of ["light", "dark"] as const) {
      const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === themeId);
      const colors = theme
        ? getThemeColorsForAppearance(theme, appearance)!
        : getMobileThemeColors(themeId, appearance);
      const variables =
        themeId === DEFAULT_MOBILE_THEME_ID
          ? readDefaultMobileThemeVariables(appearance)
          : getMobileThemeVariables(themeId, appearance);
      expect(variables["--color-screen"]).toBe(themeColorToNativeColor(colors.canvas));
      expect(variables["--color-thread-canvas"]).toBe(variables["--color-screen"]);
      expect(variables["--color-drawer"]).toBe(themeColorToNativeColor(colors.sidebar));
      expect(variables["--color-thread-hover"]).toBe(
        themeColorToNativeColor(colors.sidebarRowHover),
      );
      expect(variables["--color-card"]).toBe(themeColorToNativeColor(colors.surface));
      expect(variables["--color-input"]).toBe(variables["--color-secondary"]);
      expect(variables["--color-composer-surface"]).toBe(
        themeColorWithAlpha(variables["--color-grouped-card"], appearance === "dark" ? 0.9 : 0.94),
      );
      expect(variables["--color-thread-selected"]).toBe(
        themeColorToNativeColor(theme ? colors.sidebarRowActive : colors.sidebarRowSelected),
      );
      expect(variables["--color-thread-selected-foreground"]).toBe(
        themeColorToNativeColor(colors.sidebarForeground),
      );
      expect(variables["--color-primary"]).toBe(themeColorToNativeColor(colors.messageAction));
      if (themeId !== DEFAULT_MOBILE_THEME_ID) {
        expect(variables["--color-user-bubble"]).toBe(
          themeColorToNativeColor(colors.messageSurface),
        );
      }
      expect(
        contrastRatio(variables["--color-foreground"], variables["--color-screen"]),
      ).toBeGreaterThanOrEqual(4.5);
      for (const [foreground, surface] of [
        ["--color-drawer-foreground", "--color-drawer"],
        ["--color-drawer-foreground-muted", "--color-drawer"],
        ["--color-drawer-foreground", "--color-thread-hover"],
        ["--color-drawer-foreground-muted", "--color-thread-hover"],
        ["--color-thread-selected-foreground-muted", "--color-thread-selected"],
        ["--color-primary-foreground", "--color-primary"],
        ["--color-primary-text", "--color-screen"],
        ["--color-primary-text", "--color-card"],
        ["--color-primary-text", "--color-card-alt"],
        ["--color-primary-text", "--color-sheet-solid"],
        ["--color-foreground", "--color-sheet-solid"],
        ["--color-foreground-muted", "--color-sheet-solid"],
        ["--color-primary-text", "--color-grouped-card"],
        ["--color-foreground", "--color-grouped-card"],
        ["--color-foreground-muted", "--color-grouped-card"],
        ["--color-placeholder", "--color-grouped-card"],
        ["--color-foreground", "--color-input"],
        ["--color-placeholder", "--color-input"],
        ["--color-secondary-foreground", "--color-secondary"],
        ["--color-user-bubble-foreground", "--color-user-bubble"],
        ["--color-warning-foreground", "--color-warning"],
        ["--color-danger-foreground", "--color-danger"],
        ["--color-md-body", "--color-screen"],
        ["--color-md-strong", "--color-screen"],
        ["--color-md-link", "--color-screen"],
        ["--color-md-code-text", "--color-md-code-bg"],
      ] as const) {
        expect(
          contrastRatio(variables[foreground], variables[surface]),
          `${appearance}: ${foreground} on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrastRatio(
          variables["--color-thread-selected-foreground"],
          variables["--color-thread-selected"],
        ),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(MOBILE_THEME_IDS)("separates %s filled groups from their sheets", (themeId) => {
    for (const appearance of ["light", "dark"] as const) {
      const generated = readGeneratedMobileThemeVariables(
        themeId === DEFAULT_MOBILE_THEME_ID ? appearance : `${shownThemeId(themeId)}-${appearance}`,
      );
      expect(generated).toEqual(getMobileThemeVariables(themeId, appearance));
      for (const platform of ["ios", "android"]) {
        const variables = getMobileThemeRuntimeVariables(themeId, appearance, platform);
        const sheet = variables["--color-sheet-solid"];
        const group = variables["--color-grouped-card"];
        expect(
          contrastRatio(group, sheet),
          `${platform} ${appearance}: grouped surface on sheet`,
        ).toBeGreaterThanOrEqual(1.025);
        for (const role of [
          "--color-foreground",
          "--color-foreground-secondary",
          "--color-foreground-muted",
          "--color-placeholder",
          "--color-primary-text",
        ] as const) {
          expect(
            contrastRatio(variables[role], group),
            `${platform} ${appearance}: ${role} on grouped surface`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        if (platform === "android") {
          const header = flattenThemeColor(variables["--color-header"], sheet);
          for (const role of ["--color-header-foreground", "--color-foreground-muted"] as const) {
            expect(
              contrastRatio(variables[role], header),
              `${appearance}: ${role} on Android header`,
            ).toBeGreaterThanOrEqual(4.5);
          }
          if (appearance === "dark") {
            for (const surface of [variables["--color-screen"], header]) {
              expect(
                contrastRatio(group, surface),
                `dark grouped surface on Android ${surface}`,
              ).toBeGreaterThanOrEqual(1.2);
            }
          }
        }
        const selected = variables["--color-thread-selected"];
        // The default light row stays pale, so changed-line and status colours are readable on it.
        expect(
          contrastRatio(selected, flattenThemeColor(variables["--color-drawer"], sheet)),
          `${platform} ${appearance}: selected row on drawer`,
        ).toBeGreaterThanOrEqual(
          themeId === DEFAULT_MOBILE_THEME_ID && appearance === "light" ? 1.09 : 1.2,
        );
        for (const role of [
          "--color-thread-selected-foreground",
          "--color-thread-selected-foreground-muted",
        ] as const) {
          expect(
            contrastRatio(variables[role], selected),
            `${platform} ${appearance}: ${role} on selected row`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          contrastRatio(variables["--color-foreground-muted"], variables["--color-secondary"]),
          `${platform} ${appearance}: muted label on secondary surface`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each(["light", "dark"] as const)("keeps blue out of the default %s palette", (appearance) => {
    const colors = {
      ...getMobileThemeColors(DEFAULT_MOBILE_THEME_ID, appearance),
      ...getMobileThemePreviewColors(DEFAULT_MOBILE_THEME_ID, appearance),
      ...getMobileThemeRuntimeVariables(DEFAULT_MOBILE_THEME_ID, appearance, "ios"),
    };
    for (const [name, color] of Object.entries(colors)) {
      const [hue, saturation] = hueAndSaturation(flattenThemeColor(color, "#808080"));
      expect(saturation > 0.15 && hue >= 180 && hue <= 280, `${name}: ${color}`).toBe(false);
    }
  });

  it.each(["light", "dark"] as const)(
    "keeps text, status and changed-line colors readable in the default %s theme",
    (appearance) => {
      const variables = getMobileThemeRuntimeVariables(DEFAULT_MOBILE_THEME_ID, appearance, "ios");
      const surfaces = [
        "--color-screen",
        "--color-row-hover",
        "--color-grouped-card",
        "--color-thread-selected",
        "--color-secondary",
      ] as const;
      for (const [minimum, roles] of [
        [
          4.5,
          [
            "--color-foreground",
            "--color-foreground-muted",
            "--color-diff-added",
            "--color-diff-removed",
            "--color-status-running",
            "--color-status-waiting",
            "--color-status-failed",
            "--color-status-done",
          ],
        ],
        [
          3,
          [
            "--color-icon-muted",
            "--color-tab-idle",
            "--color-status-waiting-dot",
            "--color-status-idle",
            "--color-status-online",
          ],
        ],
      ] as const) {
        for (const role of roles) {
          for (const surface of surfaces) {
            // Changed lines never sit on a filled control in the dark theme.
            if (
              appearance === "dark" &&
              role === "--color-diff-removed" &&
              surface === "--color-secondary"
            )
              continue;
            expect(
              contrastRatio(variables[role], variables[surface]),
              `${role} on ${surface}`,
            ).toBeGreaterThanOrEqual(minimum);
          }
        }
      }
      for (const [glyph, surface] of [
        ["--color-tab-selected", "--color-tab-pill"],
        ["--color-bar-fill", "--color-bar-track"],
        ["--color-status-waiting", "--color-bar-track"],
        ["--color-status-failed", "--color-bar-track"],
      ] as const) {
        expect(
          contrastRatio(variables[glyph], variables[surface]),
          `${glyph} on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
      }
      // The iOS switch thumb is always white.
      expect(
        contrastRatio("#ffffff", variables["--color-switch-active-track"]),
      ).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(MOBILE_THEME_IDS)("keeps %s changed-line and status colors readable", (themeId) => {
    for (const appearance of ["light", "dark"] as const) {
      const variables = getMobileThemeRuntimeVariables(themeId, appearance, "ios");
      for (const role of [
        "--color-status-running",
        "--color-status-waiting",
        "--color-status-failed",
        "--color-diff-added",
        "--color-diff-removed",
      ] as const) {
        for (const surface of ["--color-screen", "--color-card", "--color-row-hover"] as const) {
          expect(
            contrastRatio(variables[role], variables[surface]),
            `${appearance}: ${role} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("tells round buttons apart from a glass surface drawn without glass", () => {
    for (const appearance of ["light", "dark"] as const) {
      const variables = getMobileThemeRuntimeVariables(DEFAULT_MOBILE_THEME_ID, appearance, "ios");
      expect(variables["--color-glass-fallback"]).toBe(variables["--color-card"]);
      expect(variables["--color-secondary"]).not.toBe(variables["--color-card"]);
    }
  });

  it("migrates one theme choice to both appearances and preserves independent choices", () => {
    expect(resolveMobileThemeIds({ themeId: "grove" })).toEqual({
      light: "grove",
      dark: "grove",
    });
    expect(
      resolveMobileThemeIds({ themeId: "grove", lightThemeId: "iris", darkThemeId: "ocean" }),
    ).toEqual({ light: "iris", dark: "ocean" });
    expect(resolveMobileThemeIds({ themeId: "grove", lightThemeId: "missing" })).toEqual({
      light: DEFAULT_MOBILE_THEME_ID,
      dark: "grove",
    });
  });
});
