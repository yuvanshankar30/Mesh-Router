import { PREVIEW_VIEWPORT_PRESETS } from "@meshrouter/shared/previewViewport";
import { describe, expect, it } from "vite-plus/test";

import {
  DESKTOP_VIEWPORTS,
  DEVICE_VIEWPORTS,
  parseViewportSize,
  rotatedViewport,
  viewportRow,
  viewportSizeKey,
} from "./viewportRows.ts";

describe("viewport rows", () => {
  it("keeps every size on its own row, also when it is rotated", () => {
    for (const viewport of [...DESKTOP_VIEWPORTS, ...DEVICE_VIEWPORTS.map((row) => row.viewport)]) {
      expect(viewportRow(viewport)).toBe(viewportSizeKey(viewport));
    }
    const phone = DEVICE_VIEWPORTS[1]!.viewport;
    expect(viewportRow(rotatedViewport(phone))).toBe(viewportSizeKey(phone));
    expect(viewportRow({ _tag: "freeform", width: 800, height: 1200 })).toBe("1200x800");
    expect(viewportRow({ _tag: "fill" })).toBe("fill");
    expect(viewportRow({ _tag: "freeform", width: 500, height: 600 })).toBe("custom");
  });

  it("names each device row as its preset", () => {
    expect(
      DEVICE_VIEWPORTS.map((row) => {
        const presetId = row.viewport._tag === "preset" ? row.viewport.presetId : null;
        return PREVIEW_VIEWPORT_PRESETS.find((preset) => preset.id === presetId)?.label;
      }),
    ).toEqual(DEVICE_VIEWPORTS.map((row) => row.label));
    expect(DEVICE_VIEWPORTS.map((row) => row.label)).toEqual([
      "iPad Mini",
      "iPhone 12 Pro",
      "iPhone SE",
    ]);
  });

  it("reads a typed size and refuses one that no page can have", () => {
    const size = { _tag: "freeform", width: 1200, height: 800 };
    for (const text of ["1200 × 800", "1200x800", " 1200, 800 px"])
      expect(parseViewportSize(text)).toEqual(size);
    for (const text of ["", "1200", "1200 800 600", "100 × 800", "1200 × 9000", "3000 × 3000"])
      expect(parseViewportSize(text)).toBeNull();
  });
});
