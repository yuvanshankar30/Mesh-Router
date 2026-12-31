import { OLD_THEME_ROSE } from "@meshrouter/contracts/legacyNames";
import "./index.css";

import { OCEAN_THEME } from "@meshrouter/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import indexHtml from "../index.html?raw";
import { resolveThreadStatusPresentation } from "./components/sidebar/SidebarThreadRow";
import { labelColors, PRIMARY_COLOR } from "./lib/annotationColors";
import { applyThemePalette } from "./themePalette";

const root = document.documentElement;

/** The page as one test sets it up, put back when the test ends. */
function page(appearance: "light" | "dark" = "light") {
  root.classList.toggle("dark", appearance === "dark");
  return {
    [Symbol.dispose]: () => {
      applyThemePalette("system");
      root.classList.remove("dark");
      document.body.replaceChildren();
    },
  };
}

/** The pixel a CSS colour paints, whatever form it is written in. */
function rgb(value: string): [number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return [red!, green!, blue!];
}

function token(name: string) {
  const probe = document.createElement("div");
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  return rgb(getComputedStyle(probe).color);
}

const spread = (color: ReadonlyArray<number>) => Math.max(...color) - Math.min(...color);

function contrast(first: ReadonlyArray<number>, second: ReadonlyArray<number>) {
  const luminance = (color: ReadonlyArray<number>) => {
    const [red, green, blue] = color.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

function element(className: string) {
  const node = document.createElement("div");
  node.className = className;
  node.textContent = "x";
  document.body.append(node);
  return getComputedStyle(node);
}

describe.each(["light", "dark"] as const)("default look, %s", (appearance) => {
  it("has no colour in its accent tokens", () => {
    using _page = page(appearance);
    for (const name of [
      "--primary",
      "--primary-foreground",
      "--ring",
      "--info",
      "--info-foreground",
      "--update",
      "--update-foreground",
      "--terminal-cursor",
      "--terminal-selection-background",
    ]) {
      expect(spread(token(name)), name).toBeLessThanOrEqual(12);
    }
  });

  it("keeps text on the accent and the focus ring readable", () => {
    using _page = page(appearance);
    expect(contrast(token("--primary"), token("--primary-foreground"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("--ring"), token("--background"))).toBeGreaterThanOrEqual(3);
  });

  it("keeps the blue of a modified file in a diff", () => {
    using _page = page(appearance);
    expect(spread(token("--diff-modified-icon"))).toBeGreaterThan(12);
  });

  it("keeps the accent of a chosen theme", () => {
    using _page = page(appearance);
    applyThemePalette("ocean", appearance);
    const colors = OCEAN_THEME.variants?.[appearance] ?? OCEAN_THEME.colors;
    expect(token("--primary")).toEqual(rgb(colors.messageAction));
    expect(token("--ring")).toEqual(rgb(colors.focus));
    expect(spread(token("--primary"))).toBeGreaterThan(12);
    applyThemePalette(OLD_THEME_ROSE, appearance);
    expect(root.dataset.themeId).toBe("rose");
    expect(spread(token("--primary"))).toBeGreaterThan(12);
  });
});

describe("no endless motion", () => {
  it.each(["animate-status-pulse", "animate-skeleton", "animate-pulse"])(
    "%s does not run",
    (className) => {
      expect(element(className).animationName).toBe("none");
    },
  );

  it("bursts once for a click of the agent's cursor and leaves nothing", () => {
    using _page = page();
    const ripple = element("animate-click-ripple");
    expect(ripple.animationName).toBe("click-ripple");
    expect(ripple.animationIterationCount).toBe("1");
  });

  it("leaves the sweep over a working line out", () => {
    using _page = page();
    expect(element("live-activity-focus").display).toBe("none");
  });

  it("keeps spinners turning", () => {
    using _page = page();
    expect(element("animate-spin").animationName).toBe("spin");
  });
});

it("draws the Ultrathink frame in one colour", () => {
  using _page = page();
  const frame = element("ultrathink-frame");
  const gradient = getComputedStyle(document.body.lastElementChild!, "::before").backgroundImage;
  expect(frame.position).toBe("relative");
  expect(new Set(gradient.match(/(?:rgb|oklch|color)\([^)]*\)/g))).toHaveProperty("size", 1);
});

// Only the labels are translated, and these tests do not read them.
const gt = ((text: unknown) => (Array.isArray(text) ? "" : () => "")) as never;

it.each([
  ["preparing", "text-foreground"],
  ["working", "text-foreground"],
  ["input", "text-warning-foreground"],
  ["action", "text-warning-foreground"],
] as const)("colours a %s thread row %s", (status, className) => {
  const presentation = resolveThreadStatusPresentation(gt, {
    status,
    goal: false,
    woke: false,
    unread: false,
  });
  expect(presentation?.className).toBe(className);
});

it("outlines a label in the near-white dark accent with a dark edge", () => {
  using _page = page("dark");
  expect(rgb(labelColors(PRIMARY_COLOR).outline)[0]).toBeLessThan(40);
});

it("starts with a grey splash accent", () => {
  const splash = indexHtml.slice(indexHtml.indexOf("const SPLASH_COLORS"));
  const accents = [...splash.slice(0, splash.indexOf("};")).matchAll(/accent: "(#\w+)"/g)];
  expect(accents).toHaveLength(2);
  for (const [, accent] of accents) expect(spread(rgb(accent!))).toBeLessThanOrEqual(12);
});

it("ends a hint too long for its field in dots", () => {
  using _page = page();
  const field = document.createElement("input");
  field.placeholder = "Paste a one-time token or pairing secret";
  document.body.append(field);
  expect(getComputedStyle(field).textOverflow).toBe("ellipsis");
  field.value = "typed";
  expect(getComputedStyle(field).textOverflow).toBe("clip");
});
