import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { statusDotAccessibilityProps } from "../../lib/accessibility";
import { cn } from "../../lib/cn";
import type { ThreadListDot } from "./threadListNesting";

const DOT_CLASS_NAME: Record<ThreadListDot, string> = {
  attention: "bg-warning-foreground",
  failed: "bg-danger-foreground",
  unread: "bg-adaptive-sky-600-400",
  working: "bg-adaptive-sky-600-400",
};

/** A gentle pulse, so work in progress differs from a finished, unread thread. */
function PulsingDot(props: { readonly className: string }) {
  const opacity = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the Reanimated loop, which runs outside React, while the dot is mounted
  useEffect(() => {
    opacity.value = withRepeat(withTiming(0.3, { duration: 900 }), -1, true);
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View style={style}>
      <View className={props.className} />
    </Animated.View>
  );
}

export function ThreadListStatusDot(props: {
  readonly dot: ThreadListDot;
  readonly accessibilityLabel?: string;
}) {
  const className = cn("h-2 w-2 rounded-full", DOT_CLASS_NAME[props.dot]);
  const content =
    props.dot === "working" ? <PulsingDot className={className} /> : <View className={className} />;
  return <View {...statusDotAccessibilityProps(props.accessibilityLabel)}>{content}</View>;
}
