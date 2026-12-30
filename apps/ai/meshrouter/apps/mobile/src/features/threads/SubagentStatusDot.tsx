import { View } from "react-native";

import { WorkingRing } from "../../components/ui/WorkingRing";
import { statusDotAccessibilityProps } from "../../lib/accessibility";
import { cn } from "../../lib/cn";
import type { SubagentRowTone } from "./threadAgentsPresentation";

const TONE_CLASS = {
  completed: "bg-status-done",
  failed: "bg-status-failed",
  stopped: "bg-status-idle",
} as const satisfies Record<Exclude<SubagentRowTone, "working">, string>;

export const SUBAGENT_TONE_TEXT_CLASS = {
  working: "text-foreground-muted",
  completed: "text-foreground-muted",
  failed: "text-status-failed",
  stopped: "text-foreground-muted",
} as const satisfies Record<SubagentRowTone, string>;

/** The words beside it say the same, so a screen reader skips it. */
export function SubagentStatusDot({ tone }: { readonly tone: SubagentRowTone }) {
  return (
    <View
      {...statusDotAccessibilityProps(undefined)}
      className="size-3.5 shrink-0 items-center justify-center"
    >
      {tone === "working" ? (
        <WorkingRing size={12} />
      ) : (
        <View className={cn("size-2 rounded-full", TONE_CLASS[tone])} />
      )}
    </View>
  );
}
