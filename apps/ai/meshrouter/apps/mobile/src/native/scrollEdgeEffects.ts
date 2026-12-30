// Avoid RN/navigation imports so node checks do not load their untranspiled Flow.

export type NativeTopScrollEdgeEffect = "automatic" | "hard" | "soft";
export type NativeHeaderScrollEdgeEffects = {
  readonly top: NativeTopScrollEdgeEffect;
  readonly bottom: "hidden";
  readonly left: "hidden";
  readonly right: "hidden";
};

/**
 * iOS 26 fades content under a bar only softly by default, so a chat's text shows through its title.
 * "hard" gives the bar a clear edge, with a lighter band and a hairline.
 */
export function nativeHeaderScrollEdgeEffects(
  os: string,
  version: number | string,
): NativeHeaderScrollEdgeEffects {
  return {
    top: os === "ios" && Number.parseInt(String(version), 10) >= 26 ? "hard" : "automatic",
    bottom: "hidden",
    left: "hidden",
    right: "hidden",
  };
}

/** For a bar that has the page's own colour, which already hides what scrolls under it. */
export const PAGE_HEADER_SCROLL_EDGE_EFFECTS: NativeHeaderScrollEdgeEffects = {
  top: "soft",
  bottom: "hidden",
  left: "hidden",
  right: "hidden",
};
