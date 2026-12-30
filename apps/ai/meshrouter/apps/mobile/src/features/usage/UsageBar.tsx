import { useState } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useDeadlinePassed } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import type { UsageTone } from "../../lib/usageTone";
import type { UsageLimitLine } from "./usageLimitCards";

const FILL = {
  normal: "bg-bar-fill",
  low: "bg-status-waiting-dot",
  critical: "bg-status-failed",
} as const satisfies Record<UsageTone, string>;

const QUOTA = {
  normal: "text-foreground",
  low: "text-status-waiting-dot",
  critical: "text-status-failed",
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

/** A window's name, how much of it is left and when it starts again, over its bar. */
export function UsageLine({ line }: { readonly line: UsageLimitLine }) {
  const largeText = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  return (
    <View>
      <View className="flex-row flex-wrap items-baseline gap-x-[8px]">
        {line.label ? <Text textRole="rowDetail">{line.label}</Text> : null}
        <Text
          textRole="rowDetail"
          className={cn(
            "shrink tabular-nums",
            line.window ? cn("font-t3-medium", QUOTA[line.tone]) : "text-foreground-muted",
          )}
        >
          {line.quota}
        </Text>
        {line.reset ? (
          // Beside the quota when it fits, and on a line of its own when it does not.
          <Text
            textRole="rowDetail"
            className={cn("tabular-nums text-foreground-muted", largeText ? "w-full" : "ml-auto")}
          >
            {line.reset}
          </Text>
        ) : null}
      </View>
      {line.description ? (
        <Text textRole="rowDetail" className="text-foreground-muted">
          {line.description}
        </Text>
      ) : null}
      {line.window ? (
        <View className="mt-[6px]">
          <UsageBar percent={line.percent} tone={line.tone} />
        </View>
      ) : null}
    </View>
  );
}

/** True once `active` has lasted `ms`, so that a shorter wait shows nothing. */
export function useLasted(active: boolean, ms: number): boolean {
  const [since, setSince] = useState<number | null>(null);
  if (active && since === null) setSince(() => Date.now());
  if (!active && since !== null) setSince(null);
  return useDeadlinePassed(active && since !== null ? since + ms : null);
}
