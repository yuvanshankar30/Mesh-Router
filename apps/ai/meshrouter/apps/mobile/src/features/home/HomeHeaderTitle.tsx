import { useAtomValue } from "@effect/atom-react";
import { useEffect, useState } from "react";
import { Animated } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { workspaceTitleShownAtom } from "../../state/home-chrome";
import type { WorkspaceSearchTab } from "../layout/workspace/workspace-tabs-state";

const FADE_MS = 150;

/** Names a tab in the header once its large title has scrolled away. Give it the tab as key. */
export function HomeHeaderTitle(props: {
  readonly tab: WorkspaceSearchTab;
  readonly title: string;
}) {
  const shown = useAtomValue(workspaceTitleShownAtom(props.tab));
  const [opacity] = useState(() => new Animated.Value(shown ? 1 : 0));
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- runs the Animated opacity fade and stops it on cleanup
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
        className="text-row-title font-mesh-semibold text-header-foreground"
        maxFontSizeMultiplier={1.4}
        numberOfLines={1}
      >
        {props.title}
      </Text>
    </Animated.View>
  );
}
