import { findSearchTokenRanges, splitSearchText } from "@meshrouter/shared/paletteSearch";
import { POP_DIRECTIONAL_ISOLATE, textDirectionIsolate } from "@meshrouter/shared/textDirection";
import type { EnvironmentThreadSearchMatch } from "@meshrouter/client-runtime/state/thread-search";

import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export function ThreadSearchMatchExcerpt(props: {
  readonly match: EnvironmentThreadSearchMatch;
  readonly query: string;
  readonly selected?: boolean;
  readonly compact?: boolean;
  /** The size of the grey line it stands in for on a phone. */
  readonly phone?: boolean;
  readonly sidebar?: boolean;
}) {
  const gt = useGT();
  const isUser = props.match.source === "user";
  const sizeClassName = props.phone ? "text-row-detail" : props.compact ? "text-sm" : "text-xs";
  const parts = splitSearchText(
    props.match.snippet,
    findSearchTokenRanges(props.match.snippet, props.query),
  );
  return (
    <Text
      className={cn(
        sizeClassName,
        props.selected
          ? "text-thread-selected-foreground-muted"
          : props.sidebar
            ? "text-drawer-foreground-muted"
            : "text-foreground-muted",
      )}
      numberOfLines={1}
    >
      <Text
        className={cn(
          sizeClassName,
          props.selected
            ? "text-thread-selected-foreground"
            : props.sidebar
              ? "text-drawer-foreground-muted"
              : "text-foreground-secondary",
        )}
      >
        {isUser
          ? gt({ context: "label before a search snippet the user wrote" })`You:`
          : gt({ context: "label before a search snippet the agent wrote" })`Agent:`}{" "}
      </Text>
      {textDirectionIsolate(props.match.snippet)}
      {parts.map((part) => (
        <Text
          className={cn(
            sizeClassName,
            part.highlighted && "font-mesh-medium",
            props.selected
              ? "text-thread-selected-foreground"
              : part.highlighted
                ? props.sidebar
                  ? "text-drawer-foreground"
                  : "text-foreground"
                : props.sidebar
                  ? "text-drawer-foreground-muted"
                  : "text-foreground-muted",
          )}
          key={part.start}
        >
          {part.text}
        </Text>
      ))}
      {POP_DIRECTIONAL_ISOLATE}
    </Text>
  );
}
