import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { WorkingRing } from "../../components/ui/WorkingRing";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import type { SessionRowGlyph } from "./sessionRowPresentation";

const SYMBOLS = {
  waiting: { ios: "hourglass", android: "more_vert" },
  failed: "exclamationmark.circle",
  woke: "alarm",
  snoozed: "alarm",
  unsent: "clock",
  draft: "square.and.pencil",
  offline: "wifi.slash",
} as const satisfies Partial<Record<SessionRowGlyph, AppSymbolName>>;

function Glyph(props: {
  readonly glyph: SessionRowGlyph;
  readonly pr: ThreadPrPresentation | null;
}) {
  const m = useMessages();
  const { glyph, pr } = props;
  switch (glyph) {
    case "idle":
      return <View className="size-2.5 rounded-full border-[1.5px] border-status-idle" />;
    case "done":
      return <View className="size-[9px] rounded-full bg-status-done" />;
    case "attention":
      return <View className="size-2.5 rounded-full bg-status-waiting-dot" />;
    case "working":
      return <WorkingRing size={16} />;
    case "pull-request": {
      if (pr === null) return null;
      const status = pr.state && pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }, m);
      return (
        <SymbolView
          name={
            pr.kind === "stack"
              ? PullRequestGlyph.stack
              : status
                ? status.icon
                : PullRequestGlyph.pullRequest
          }
          size={14}
          tintColorClassName={status ? status.tint : "accent-foreground-muted"}
          type="monochrome"
        />
      );
    }
    default:
      return (
        <SymbolView
          name={SYMBOLS[glyph]}
          size={glyph === "failed" ? 17 : 16}
          tintColorClassName={
            glyph === "failed" ? "accent-status-failed" : "accent-foreground-muted"
          }
          type="monochrome"
        />
      );
  }
}

/** The mark at the end of a phone row. The row's label says it, so VoiceOver skips it. */
export function SessionStatusGlyph(props: {
  readonly glyph: SessionRowGlyph | null;
  readonly pr: ThreadPrPresentation | null;
  /** What a tap on the mark does instead of opening the chat. */
  readonly action: { readonly label: string; readonly onPress: () => void } | null;
}) {
  if (props.glyph === null) return null;
  const mark = <Glyph glyph={props.glyph} pr={props.pr} />;
  if (props.action === null) return mark;
  return (
    <Pressable
      // 44pt of touch in the slot's 24pt of layout.
      className="-m-2.5 size-[44px] items-center justify-center active:opacity-60"
      accessibilityRole="button"
      accessibilityLabel={props.action.label}
      onPress={props.action.onPress}
      // Or lifting the finger off the row's long-press menu would also tap the mark.
      onLongPress={() => undefined}
    >
      {mark}
    </Pressable>
  );
}
