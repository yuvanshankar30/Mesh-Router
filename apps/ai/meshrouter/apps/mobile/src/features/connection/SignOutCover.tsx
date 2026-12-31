import { useAtomValue } from "@effect/atom-react";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useControlTheme } from "../../components/ui/useControlTheme";
import { preloadWelcomeArt } from "../../components/ui/WelcomeIntro";
import { hasDirectComputerAtom } from "../../gate/directComputers";
import { gateSessionAtom, hasWebsiteComputers, removalAtom } from "../../gate/session";

// The welcome artwork and the native splash are opaque, so the page behind them matches their
// own background, which is the page colour of the default theme, not of the chosen one.
export const ART_BACKGROUND = { dark: "bg-[#191919]", light: "bg-white" } as const;

// Bundled images decode in a few frames; the limits keep a failed decode or a stuck navigation
// from holding the cover.
const PRELOAD_MS = 1_500;
const COVER_MS = 4_000;
let welcomeShown: (() => void) | null = null;

/** Welcome is on the screen: the cover over a sign-out can go. */
export const uncoverSignOut = () => welcomeShown?.();

/**
 * A sign-out, or a session that ended, closes the whole navigation tree and opens another one.
 * This shows Welcome's background from the moment the old tree goes until Welcome is on the
 * screen, so it lives outside both.
 */
export function SignOutCover() {
  const session = useAtomValue(gateSessionAtom, (value) => value.state);
  const removing = useAtomValue(removalAtom) !== null;
  const hasDirectComputer = useAtomValue(hasDirectComputerAtom);
  const { colorScheme } = useControlTheme();
  const signedIn = session === "signed-in";
  const [wasSignedIn, setWasSignedIn] = useState(signedIn);
  const [covering, setCovering] = useState(false);
  // With a computer of its own left, the app stays open.
  const staysOpen =
    signedIn || (session === "signed-out" && hasDirectComputer && !hasWebsiteComputers());

  // Set while rendering, so that no frame shows the app without either tree.
  if (wasSignedIn !== signedIn) setWasSignedIn(signedIn);
  const covers = removing || (!staysOpen && (covering || wasSignedIn));
  if (covering !== covers) setCovering(covers);

  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- keep the cover until Welcome reports its native presentation has finished.
  useEffect(() => {
    if (!covering || removing) return;
    let cancelled = false;
    const uncover = () => {
      if (!cancelled) setCovering(false);
    };
    // Welcome's first frame must already hold the decoded artwork, as at launch.
    const artwork = Promise.race([
      preloadWelcomeArt(colorScheme).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, PRELOAD_MS)),
    ]);
    const shown = () => void artwork.then(uncover);
    welcomeShown = shown;
    const limit = setTimeout(uncover, COVER_MS);
    return () => {
      cancelled = true;
      clearTimeout(limit);
      if (welcomeShown === shown) welcomeShown = null;
    };
  }, [colorScheme, covering, removing]);

  if (!covers) return null;
  return (
    <View
      testID="sign-out-cover"
      className={ART_BACKGROUND[colorScheme]}
      style={StyleSheet.absoluteFill}
    />
  );
}
