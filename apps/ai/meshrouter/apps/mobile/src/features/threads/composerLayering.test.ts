import { describe, expect, it } from "vite-plus/test";

import { composerFadeStops, composerNeighbors, composerOverlayKind } from "./composerLayering";

describe("the fade under a composer", () => {
  it("runs from clear, past half at the composer's top edge, to solid at its bottom edge", () => {
    expect(composerFadeStops("#000000", 33)).toEqual([
      "rgba(0, 0, 0, 0) 0px",
      "rgba(0, 0, 0, 0.55) 33px",
      "rgba(0, 0, 0, 1) 100%",
    ]);
  });
});

describe("what floats over a chat's composer", () => {
  it("hides the pill while the command list is open, and only then", () => {
    expect(composerNeighbors(composerOverlayKind(true, true)).pillHidden).toBe(true);
    expect(composerNeighbors(composerOverlayKind(false, true)).pillHidden).toBe(false);
    expect(composerNeighbors(composerOverlayKind(false, false)).pillHidden).toBe(false);
  });

  it("keeps the pill and cards over the fade until the composer floats over them", () => {
    expect(composerNeighbors(null).zIndex).toBe(1);
    expect(composerNeighbors("commands").zIndex).toBe(0);
    expect(composerNeighbors("voice").zIndex).toBe(0);
  });
});
