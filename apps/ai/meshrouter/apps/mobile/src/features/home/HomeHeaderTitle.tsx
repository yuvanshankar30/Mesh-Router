import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Animated } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { homeTitleShownAtom } from "../../state/home-chrome";
import { WORKSPACE_TAB_LABELS } from "../layout/workspace/navigation-tabs";

const FADE_MS = 150;

/** Names the chat list in the header once its large title has scrolled away. */
export function HomeHeaderTitle() {
  const m = useMessages();
  const shown = useAtomValue(homeTitleShownAtom);
  const [opacity] = useState(() => new Animated.Value(shown ? 1 : 0));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the Animated opacity fade and stops it on cleanup
  useEffect(() => {
    // The native driver blanks views UIKit hosts in its header.
    const fade = Animated.timing(opacity, {
      duration: FADE_MS,
      toValue: shown ? 1 : 0,
      useNativeDriver: false,
    });
    fade.start();
    return () => fade.stop();
  }, [opacity, shown]);
  return (
    <Animated.View accessibilityElementsHidden={!shown} style={{ opacity }}>
      <Text
        accessibilityRole="header"
        className="text-row-title font-t3-semibold text-header-foreground"
        maxFontSizeMultiplier={1.4}
        numberOfLines={1}
      >
        {m(WORKSPACE_TAB_LABELS.threads)}
      </Text>
    </Animated.View>
  );
}
