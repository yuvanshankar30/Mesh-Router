import { expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../test/render";
import { SidebarStageBackdrop } from "./SidebarStageBackdrop";

/** Whether the colour an element ends up with has a hue of its own. */
function isGrey(color: string) {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return Math.max(red!, green!, blue!) - Math.min(red!, green!, blue!) <= 2;
}

it.each(["light", "dark"])(
  "draws the art behind the sidebar's header in grey, %s",
  async (mode) => {
    using _mode = {
      [Symbol.dispose]: () => document.documentElement.classList.remove("dark"),
    };
    document.documentElement.classList.toggle("dark", mode === "dark");
    await using _dev = await render(<SidebarStageBackdrop variant="dev" />);
    await using _nightly = await render(<SidebarStageBackdrop variant="nightly" />);
    const probe = document.body.appendChild(document.createElement("i"));
    const names = [...document.styleSheets]
      .flatMap((sheet) =>
        sheet.cssRules.length > 0 ? [...sheet.cssRules].map((rule) => rule.cssText) : [],
      )
      .join("\n")
      .matchAll(/--stage-(?:art|night)-[\w-]+(?=:)/g);
    const tokens = new Set([...names].map(([name]) => name));
    expect(tokens.size).toBeGreaterThan(10);
    const coloured = [...tokens].filter((token) => {
      probe.style.color = `var(${token})`;
      return !isGrey(getComputedStyle(probe).color);
    });
    probe.remove();
    expect(coloured).toEqual([]);
  },
);
