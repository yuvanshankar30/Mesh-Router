import { View } from "react-native";

import { cn } from "../../lib/cn";
import type { UsageTone } from "../../lib/usageTone";

const FILL = {
  normal: "bg-bar-fill",
  low: "bg-status-waiting",
  critical: "bg-status-failed",
} as const satisfies Record<UsageTone, string>;

const HEIGHT = 6;

/** One unbroken bar. The words beside it carry its value, so screen readers skip it. */
export function UsageBar(props: { readonly percent: number; readonly tone: UsageTone }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="overflow-hidden rounded-full bg-bar-track"
      style={{ height: HEIGHT }}
    >
      {props.percent > 0 ? (
        <View
          className={cn("h-full rounded-full", FILL[props.tone])}
          style={{ width: `${props.percent}%`, minWidth: HEIGHT }}
        />
      ) : null}
    </View>
  );
}
