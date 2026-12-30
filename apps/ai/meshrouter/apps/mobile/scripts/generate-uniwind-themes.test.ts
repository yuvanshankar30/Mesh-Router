import { describe, expect, it } from "vite-plus/test";
import * as NodeFS from "node:fs";

import { flattenThemeColor, themeColorContrastRatio } from "../src/lib/mobileTheme.ts";
import { customThemeNames, getGeneratedUniwindThemeOutputs } from "./generate-uniwind-themes.mts";

const css = getGeneratedUniwindThemeOutputs()[0]![1];

function variablesOf(name: string): Record<string, string> {
  const block = new RegExp(`@variant ${name} \\{([^}]*)\\}`, "u").exec(css)?.[1] ?? "";
  return Object.fromEntries(
    Array.from(block.matchAll(/(--color-[a-z0-9-]+): ([^;]+);/gu), ([, key, value]) => [
      key!,
      value!,
    ]),
  );
}

describe("generated theme files", () => {
  it("are up to date", () => {
    for (const [filename, contents] of getGeneratedUniwindThemeOutputs()) {
      expect(NodeFS.readFileSync(filename, "utf8"), filename).toBe(contents);
    }
  });

  it.each(["light", "dark", ...customThemeNames])(
    "show only status colors and grey in %s",
    (name) => {
      const colors = variablesOf(name);
      const online = colors["--color-status-online"];
      const failed = colors["--color-status-failed"];
      const muted = colors["--color-foreground-muted"];
      const screen = colors["--color-screen"]!;
      for (const [family, wanted] of [
        ["emerald-600-400", online],
        ["emerald-700-300", online],
        ["rose-500-400", failed],
        ["rose-600-400", failed],
        ["violet-600-400", muted],
        ["violet-700-300", muted],
        ["violet-500-a12-a16", colors["--color-subtle"]],
        ["fuchsia-600-300", muted],
      ] as const) {
        expect(colors[`--color-adaptive-${family}`], family).toBe(wanted);
      }
      expect(
        themeColorContrastRatio(muted!, flattenThemeColor(colors["--color-subtle"]!, screen)),
        "grey on its own fill",
      ).toBeGreaterThanOrEqual(4.5);
      for (const [text, fill] of [
        ["emerald-700-300", "emerald-500-a12-a16"],
        ["rose-600-400", "rose-500-a12-a16"],
      ] as const) {
        expect(
          themeColorContrastRatio(
            colors[`--color-adaptive-${text}`]!,
            flattenThemeColor(colors[`--color-adaptive-${fill}`]!, screen),
          ),
          `${text} on its own fill`,
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );
});
