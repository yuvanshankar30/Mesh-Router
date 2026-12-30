import { View } from "react-native";

import { WorkingRing } from "../../components/ui/WorkingRing";
import { statusDotAccessibilityProps } from "../../lib/accessibility";
import { cn } from "../../lib/cn";
import { threadListStatusDotClassName } from "./threadListDotShape";
import type { ThreadListDot } from "./threadListNesting";

export function ThreadListStatusDot(props: {
  readonly dot: ThreadListDot;
  readonly accessibilityLabel?: string;
}) {
  return (
    <View {...statusDotAccessibilityProps(props.accessibilityLabel)}>
      {props.dot === "working" ? (
        <WorkingRing size={12} />
      ) : (
        <View className={cn("h-2 w-2 rounded-full", threadListStatusDotClassName(props.dot))} />
      )}
    </View>
  );
}
