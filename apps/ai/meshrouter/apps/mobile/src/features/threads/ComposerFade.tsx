import { Platform, View } from "react-native";
import { withUniwind } from "uniwind";

import { composerFadeStops } from "./composerLayering";

// A plain View: Reanimated's View drops experimental_backgroundImage.
const Fade = withUniwind(
  function FadeView(props: {
    readonly above: number;
    readonly bottomInset: number;
    readonly color?: string;
  }) {
    const { above, bottomInset, color } = props;
    if (!color) return null;
    return (
      <>
        <View
          pointerEvents="none"
          className="absolute inset-x-0"
          style={{
            top: -above,
            bottom: bottomInset,
            experimental_backgroundImage: `linear-gradient(to bottom, ${composerFadeStops(color, above).join(", ")})`,
          }}
        />
        <View
          pointerEvents="none"
          className="absolute inset-x-0 bottom-0"
          style={{ height: bottomInset, backgroundColor: color }}
        />
      </>
    );
  },
  { color: { fromClassName: "colorClassName", styleProperty: "accentColor" } },
);

/**
 * The page colour coming up under a composer, so text scrolled behind it ends in the page instead
 * of showing through. Android's composer has its own solid panel.
 */
export function ComposerFade(props: {
  /** How far over the composer the fade starts. */
  readonly above: number;
  /** The space under the composer, which stays solid. */
  readonly bottomInset: number;
}) {
  if (Platform.OS === "android") return null;
  return <Fade colorClassName="accent-screen" {...props} />;
}

/** The gap between a composer's top edge and where its fade starts. */
export const COMPOSER_FADE_ABOVE = 33;
