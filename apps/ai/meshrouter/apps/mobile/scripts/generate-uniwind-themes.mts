#!/usr/bin/env node

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import tailwindColors from "tailwindcss/colors";
import {
  BUILT_IN_THEME_IDS,
  shownThemeId,
  type BuiltInThemeId,
} from "@t3tools/shared/themePalettes";

import {
  createMobileThemeVariables,
  getMobileThemeColors,
  getMobileThemeVariables,
  DEFAULT_MOBILE_THEME_ID,
  themeColorWithAlpha,
  type MobileThemeAppearance,
  type MobileThemeVariables,
} from "../src/lib/mobileTheme.ts";

const APPEARANCES = ["light", "dark"] as const;
const GENERATED_CSS_PATH = NodePath.resolve(import.meta.dirname, "../generated-uniwind-themes.css");
const GENERATED_NAMES_PATH = NodePath.resolve(
  import.meta.dirname,
  "../generated-uniwind-theme-names.json",
);
const GENERATED_DEFAULT_VARIABLES_PATH = NodePath.resolve(
  import.meta.dirname,
  "../generated-uniwind-default-theme-variables.json",
);
const GENERATED_CLERK_THEME_PATH = NodePath.resolve(import.meta.dirname, "../clerk-theme.json");

type TailwindColorFamily = keyof typeof tailwindColors;
type TailwindColorShade = 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950;

const color = (family: TailwindColorFamily, shade?: TailwindColorShade, opacity = 1): string => {
  const familyColors = tailwindColors[family];
  const value =
    typeof familyColors === "string"
      ? shade === undefined
        ? familyColors
        : undefined
      : shade === undefined
        ? undefined
        : familyColors[String(shade) as keyof typeof familyColors];
  if (value === undefined) {
    throw new Error(`Unknown Tailwind color ${family}${shade === undefined ? "" : `-${shade}`}.`);
  }
  if (opacity === 1) return value;

  const percentage = Number((opacity * 100).toFixed(4));
  const oklch = /^oklch\((.*)\)$/.exec(value);
  if (oklch) return `oklch(${oklch[1]} / ${percentage}%)`;
  if (value === "#fff") return `rgb(255 255 255 / ${percentage}%)`;
  if (value === "#000") return `rgb(0 0 0 / ${percentage}%)`;
  return `color-mix(in srgb, ${value} ${percentage}%, transparent)`;
};

// Named palette themes need semantic appearance variables because their names are neither light nor dark.
const ADAPTIVE_COLORS: Readonly<Record<string, readonly [light: string, dark: string]>> = {
  "--color-adaptive-amber-50-950-a40": [color("amber", 50), color("amber", 950, 0.4)],
  "--color-adaptive-amber-200-900-a60": [color("amber", 200), color("amber", 900, 0.6)],
  "--color-adaptive-amber-500-a12-a16": [color("amber", 500, 0.12), color("amber", 500, 0.16)],
  "--color-adaptive-amber-500-a10-400-a10": [color("amber", 500, 0.1), color("amber", 400, 0.1)],
  "--color-adaptive-amber-500-a25-400-a25": [color("amber", 500, 0.25), color("amber", 400, 0.25)],
  "--color-adaptive-amber-700-400": [color("amber", 700), color("amber", 400)],
  "--color-adaptive-amber-800-200": [color("amber", 800), color("amber", 200)],
  "--color-adaptive-black-a2p5-white-a2p5": [
    color("black", undefined, 0.025),
    color("white", undefined, 0.025),
  ],
  "--color-adaptive-neutral-100-900": [color("neutral", 100), color("neutral", 900)],
  "--color-adaptive-neutral-200-700-a60": [color("neutral", 200), color("neutral", 700, 0.6)],
  "--color-adaptive-neutral-200-800": [color("neutral", 200), color("neutral", 800)],
  "--color-adaptive-neutral-200-a70-white-a8": [
    color("neutral", 200, 0.7),
    color("white", undefined, 0.08),
  ],
  "--color-adaptive-neutral-200-white-a6": [color("neutral", 200), color("white", undefined, 0.06)],
  "--color-adaptive-neutral-200-white-a8": [color("neutral", 200), color("white", undefined, 0.08)],
  "--color-adaptive-neutral-200-a80-white-a8": [
    color("neutral", 200, 0.8),
    color("white", undefined, 0.08),
  ],
  "--color-adaptive-neutral-300-a60-white-a12": [
    color("neutral", 300, 0.6),
    color("white", undefined, 0.12),
  ],
  "--color-adaptive-neutral-400-500": [color("neutral", 400), color("neutral", 500)],
  "--color-adaptive-neutral-400-a60-500-a60": [
    color("neutral", 400, 0.6),
    color("neutral", 500, 0.6),
  ],
  "--color-adaptive-neutral-400-a80-500-a80": [
    color("neutral", 400, 0.8),
    color("neutral", 500, 0.8),
  ],
  "--color-adaptive-neutral-500-a10-a16": [color("neutral", 500, 0.1), color("neutral", 500, 0.16)],
  "--color-adaptive-neutral-500-400": [color("neutral", 500), color("neutral", 400)],
  "--color-adaptive-neutral-500-500": [color("neutral", 500), color("neutral", 500)],
  "--color-adaptive-neutral-600-300": [color("neutral", 600), color("neutral", 300)],
  "--color-adaptive-neutral-600-400": [color("neutral", 600), color("neutral", 400)],
  "--color-adaptive-neutral-950-50": [color("neutral", 950), color("neutral", 50)],
  "--color-adaptive-neutral-950-a5-white-a5": [
    color("neutral", 950, 0.05),
    color("white", undefined, 0.05),
  ],
  "--color-adaptive-neutral-950-a10-white-a10": [
    color("neutral", 950, 0.1),
    color("white", undefined, 0.1),
  ],
  "--color-adaptive-red-50-950-a80": [color("red", 50), color("red", 950, 0.8)],
  "--color-adaptive-red-200-800": [color("red", 200), color("red", 800)],
  "--color-adaptive-red-600-a80-400-a80": [color("red", 600, 0.8), color("red", 400, 0.8)],
  "--color-adaptive-red-700-300": [color("red", 700), color("red", 300)],
  "--color-adaptive-white-neutral-950-a70": [color("white"), color("neutral", 950, 0.7)],
  "--color-adaptive-zinc-500-a12-a16": [color("zinc", 500, 0.12), color("zinc", 500, 0.16)],
  "--color-adaptive-zinc-500-400": [color("zinc", 500), color("zinc", 400)],
  "--color-adaptive-zinc-600-300": [color("zinc", 600), color("zinc", 300)],
};

export const customThemeNames = BUILT_IN_THEME_IDS.flatMap((themeId) =>
  APPEARANCES.map((appearance) => `${shownThemeId(themeId)}-${appearance}`),
);

// The app shows two status hues, green and red. These names keep the Tailwind family they had, so
// the class names stay, but they take the theme's own status and grey colors.
const statusVariablesFor = (colors: MobileThemeVariables, appearance: MobileThemeAppearance) => {
  const online = colors["--color-status-online"];
  const failed = colors["--color-status-failed"];
  const grey = colors["--color-foreground-muted"];
  const fill = colors["--color-subtle"];
  const faded = (value: string, light: number, dark: number) =>
    themeColorWithAlpha(value, appearance === "light" ? light : dark);
  return {
    "--color-adaptive-emerald-500-a12-a16": faded(online, 0.12, 0.16),
    "--color-adaptive-emerald-600-400": online,
    "--color-adaptive-emerald-700-300": online,
    "--color-adaptive-fuchsia-500-a50-300-a40": faded(grey, 0.5, 0.4),
    "--color-adaptive-fuchsia-600-300": grey,
    "--color-adaptive-rose-100-500-a18": faded(failed, 0.12, 0.18),
    "--color-adaptive-rose-100-a80-500-a12": faded(failed, 0.1, 0.12),
    "--color-adaptive-rose-300-a70-400-a28": faded(failed, 0.3, 0.28),
    "--color-adaptive-rose-500-a12-a16": faded(failed, 0.12, 0.16),
    "--color-adaptive-rose-500-400": failed,
    "--color-adaptive-rose-600-400": failed,
    "--color-adaptive-violet-500-a12-a16": fill,
    "--color-adaptive-violet-600-400": grey,
    "--color-adaptive-violet-700-300": grey,
  };
};

const variablesFor = (
  themeId: BuiltInThemeId | typeof DEFAULT_MOBILE_THEME_ID,
  appearance: MobileThemeAppearance,
) => {
  const colors = getMobileThemeVariables(themeId, appearance);
  return {
    ...colors,
    ...Object.fromEntries(
      Object.entries(ADAPTIVE_COLORS).map(([name, [light, dark]]) => [
        name,
        appearance === "light" ? light : dark,
      ]),
    ),
    ...statusVariablesFor(colors, appearance),
    ...clerkVariablesFor(appearance),
  };
};

// Profile pages must match Clerk's build-time palette even with a named app theme.
const clerkColorsFor = (appearance: MobileThemeAppearance) => {
  const variables = createMobileThemeVariables(
    getMobileThemeColors(DEFAULT_MOBILE_THEME_ID, appearance),
    appearance,
  );
  return {
    primary: variables["--color-primary"],
    background: variables["--color-sheet-solid"],
    input: variables["--color-input"],
    danger: variables["--color-danger-foreground"],
    success: variables["--color-status-online"],
    warning: variables["--color-warning-foreground"],
    foreground: variables["--color-foreground"],
    mutedForeground: variables["--color-foreground-muted"],
    primaryForeground: variables["--color-primary-foreground"],
    inputForeground: variables["--color-foreground"],
    neutral: variables["--color-secondary"],
    border: variables["--color-border"],
    ring: variables["--color-focus"],
    muted: variables["--color-subtle"],
    shadow: variables["--color-primary-shadow"],
  };
};

const clerkVariablesFor = (appearance: MobileThemeAppearance) => {
  const colors = clerkColorsFor(appearance);
  return {
    "--color-clerk-page": colors.background.toLowerCase(),
    "--color-clerk-foreground": colors.foreground.toLowerCase(),
    "--color-clerk-foreground-muted": colors.mutedForeground.toLowerCase(),
    "--color-clerk-border": colors.border,
    "--color-clerk-danger": colors.danger.toLowerCase(),
  };
};

const renderVariant = (name: string, variables: Readonly<Record<string, string>>) => {
  const declarations = Object.entries(variables)
    .map(([variable, value]) => `      ${variable}: ${value};`)
    .join("\n");
  return `    @variant ${name} {\n${declarations}\n    }`;
};

export const renderUniwindThemesCSS = () => {
  const variants = [
    ...APPEARANCES.map((appearance) =>
      renderVariant(appearance, variablesFor(DEFAULT_MOBILE_THEME_ID, appearance)),
    ),
    ...BUILT_IN_THEME_IDS.flatMap((themeId) =>
      APPEARANCES.map((appearance) =>
        renderVariant(`${shownThemeId(themeId)}-${appearance}`, variablesFor(themeId, appearance)),
      ),
    ),
  ];
  return [
    "/* Generated by scripts/generate-uniwind-themes.mts. Do not edit manually. */",
    "@layer theme {",
    "  :root {",
    variants.join("\n\n"),
    "  }",
    "}",
    "",
  ].join("\n");
};

export const renderDefaultThemeVariablesJSON = () =>
  `${JSON.stringify(
    Object.fromEntries(
      APPEARANCES.map((appearance) => [
        appearance,
        getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, appearance),
      ]),
    ),
    null,
    2,
  )}\n`;

export const getGeneratedUniwindThemeOutputs = (): ReadonlyArray<
  readonly [filename: string, contents: string]
> => [
  [GENERATED_CSS_PATH, renderUniwindThemesCSS()],
  [GENERATED_NAMES_PATH, `${JSON.stringify(customThemeNames, null, 2)}\n`],
  [GENERATED_DEFAULT_VARIABLES_PATH, renderDefaultThemeVariablesJSON()],
  [
    GENERATED_CLERK_THEME_PATH,
    `${JSON.stringify({ colors: clerkColorsFor("light"), darkColors: clerkColorsFor("dark"), design: { borderRadius: 18 } }, null, 2)}\n`,
  ],
];

const writeFileAtomically = (filename: string, contents: string) => {
  const current = NodeFS.existsSync(filename) ? NodeFS.readFileSync(filename, "utf8") : null;
  if (current === contents) return;

  const temporaryFilename = `${filename}.${process.pid}.tmp`;
  try {
    NodeFS.writeFileSync(temporaryFilename, contents);
    NodeFS.renameSync(temporaryFilename, filename);
  } finally {
    if (NodeFS.existsSync(temporaryFilename)) NodeFS.unlinkSync(temporaryFilename);
  }
};

if (import.meta.main) {
  const checkOnly = process.argv.includes("--check");
  for (const [filename, contents] of getGeneratedUniwindThemeOutputs()) {
    if (checkOnly) {
      const current = NodeFS.existsSync(filename) ? NodeFS.readFileSync(filename, "utf8") : null;
      if (current !== contents) {
        console.error(
          `${NodePath.relative(process.cwd(), filename)} is stale. Run vp run --filter @t3tools/mobile generate.`,
        );
        process.exitCode = 1;
      }
      continue;
    }
    // Atomic replacement prevents Metro from compiling partial CSS.
    writeFileAtomically(filename, contents);
  }
}
