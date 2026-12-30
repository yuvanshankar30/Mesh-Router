import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { useGT, useMessages, select } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import { cn } from "../../lib/cn";
import { RelativeTime } from "../../components/RelativeTime";
import {
  selectedThreadRowColors,
  THREAD_LIST_SIDEBAR_ROW_STYLE,
  THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE,
} from "../threads/thread-list-row-appearance";
import {
  ListRowDetailLine,
  ListRowSlot,
  PullRequestAvatar,
  PullRequestDiffStats,
} from "./PullRequestPresentation";
import {
  pullRequestLabelColor,
  pullRequestListDiffStatsLabel,
  pullRequestListReviewStatus,
  pullRequestListRowsAreEqual,
  type EnvironmentPullRequestListEntry,
} from "./pullRequestList";
import {
  pullRequestChecksStatus,
  pullRequestConflict,
  pullRequestStatus,
} from "./pullRequestStatus";
import { PullRequestGlyph } from "./pullRequestGlyphs";

/** A label as list rows show it: its color as a dot, truncating. */
export function ListRowLabel(props: {
  readonly label: { readonly name: string; readonly color: string | null };
  readonly textClassName: string;
}) {
  const color = pullRequestLabelColor(props.label.color);
  return (
    <View className="min-w-0 shrink flex-row items-center gap-1" style={{ maxWidth: 160 }}>
      {color ? (
        <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: color }} />
      ) : null}
      <Text className={cn("shrink text-2xs", props.textClassName)} numberOfLines={1}>
        {props.label.name}
      </Text>
    </View>
  );
}

export const PullRequestListRow = memo(
  function PullRequestListRow(props: {
    readonly item: EnvironmentPullRequestListEntry;
    readonly onSelect: (item: EnvironmentPullRequestListEntry) => void;
    readonly selected: boolean;
    readonly sidebar: boolean;
    readonly busy: boolean;
    readonly getActions: (item: EnvironmentPullRequestListEntry) => MenuProps["actions"];
    readonly onAction: (item: EnvironmentPullRequestListEntry, action: string) => void;
  }) {
    const { item } = props;
    const foreground = props.selected
      ? selectedThreadRowColors.foregroundClassName
      : props.sidebar
        ? "text-drawer-foreground"
        : "text-foreground";
    const mutedForeground = props.selected
      ? selectedThreadRowColors.mutedForegroundClassName
      : props.sidebar
        ? "text-drawer-foreground-muted"
        : "text-foreground-muted";
    const mutedDot = props.selected
      ? "bg-thread-selected-foreground-muted"
      : props.sidebar
        ? "bg-drawer-foreground-muted"
        : "bg-foreground-muted";
    const mutedTint = props.selected
      ? selectedThreadRowColors.mutedIconTintClassName
      : props.sidebar
        ? "accent-drawer-foreground-muted"
        : "accent-foreground-muted";
    const gt = useGT();
    const m = useMessages();
    const status = pullRequestStatus(item, m);
    const conflict = pullRequestConflict(item, m);
    const review = pullRequestListReviewStatus(item, m);
    const checksSpoken = item.checksState
      ? {
          passing: gt`checks passing`,
          failing: gt`checks failing`,
          pending: gt`checks pending`,
        }[item.checksState]
      : null;
    const checksLabel = item.checksState
      ? {
          passing: gt`Checks passing`,
          failing: gt`Checks failing`,
          pending: gt`Checks pending`,
        }[item.checksState]
      : undefined;
    const checks = item.checksState ? pullRequestChecksStatus(item.checksState) : null;
    return (
      <View style={props.sidebar ? THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE : undefined}>
        <Menu
          shouldOpenOnLongPress
          title={`#${item.number} · ${item.repository}`}
          actions={props.getActions(item)}
          onPressAction={({ nativeEvent }) => props.onAction(item, nativeEvent.event)}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: props.selected, busy: props.busy }}
            accessibilityLabel={[
              gt`${select(
                {
                  term: changeRequestTermKind(
                    sourceControlClients.get(item.provider).changeRequest,
                  ),
                },
                {
                  mr: "Merge request",
                  cr: "Change request",
                  other: "Pull request",
                },
              )} ${{ number: item.number }}`,
              item.title,
              status.label,
              item.visibility === "private" ? gt`Private` : null,
              conflict ? conflict.label.toLowerCase() : null,
              gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
              review ? review.accessibleLabel : null,
              checksSpoken,
              item.stack
                ? gt`stack ${{ position: item.stack.position }} of ${{ size: item.stack.size }}`
                : null,
              item.labels.length ? item.labels.map((label) => label.name).join(", ") : null,
              pullRequestListDiffStatsLabel(item, m),
            ]
              .filter((part) => part !== null)
              .join(", ")}
            accessibilityHint={gt`Double tap to open. Touch and hold for quick actions.`}
            onPress={() => props.onSelect(item)}
            disabled={props.busy}
            style={props.sidebar ? THREAD_LIST_SIDEBAR_ROW_STYLE : undefined}
            className={cn(
              "flex-row overflow-hidden",
              !props.sidebar && "gap-[16px] px-[24px] py-[13px] active:bg-row-hover",
              props.sidebar && "gap-3 bg-drawer",
              props.sidebar && !props.selected && "active:bg-thread-hover",
              props.selected && "bg-thread-selected",
              props.busy && "opacity-50",
            )}
          >
            <View className="min-w-0 flex-1 gap-[3px]">
              <Text textRole="rowTitle" className={foreground} numberOfLines={2}>
                {item.title}
              </Text>
              <ListRowDetailLine
                parts={[item.repository, `#${item.number}`]}
                textClassName={mutedForeground}
                dotClassName={mutedDot}
                tail={
                  item.additions || item.deletions ? (
                    <PullRequestDiffStats additions={item.additions} deletions={item.deletions} />
                  ) : (
                    <Text textRole="rowDetail" className={cn("tabular-nums", mutedForeground)}>
                      <RelativeTime timestamp={item.updatedAt} />
                    </Text>
                  )
                }
              />
              {item.author ||
              item.labels.length > 0 ||
              item.visibility === "private" ||
              item.stack ||
              checks ||
              review ||
              conflict ? (
                <View className="min-h-[20px] flex-row items-center gap-1.5">
                  {item.author ? <PullRequestAvatar actor={item.author} size={16} /> : null}
                  {item.labels.slice(0, 2).map((label) => (
                    <ListRowLabel key={label.name} label={label} textClassName={mutedForeground} />
                  ))}
                  {item.labels.length > 2 ? (
                    <Text className={cn("shrink-0 text-2xs", mutedForeground)}>
                      +{item.labels.length - 2}
                    </Text>
                  ) : null}
                  {item.visibility === "private" ? (
                    <SymbolView
                      name={PullRequestGlyph.private}
                      size={11}
                      tintColorClassName={mutedTint}
                    />
                  ) : null}
                  {item.stack ? (
                    <View className="shrink-0 flex-row items-center gap-1">
                      <SymbolView
                        name={PullRequestGlyph.stack}
                        size={12}
                        tintColorClassName={mutedTint}
                      />
                      <Text className={cn("text-2xs tabular-nums", mutedForeground)}>
                        {item.stack.position}/{item.stack.size}
                      </Text>
                    </View>
                  ) : null}
                  {checks ? (
                    <View className="shrink-0" accessibilityLabel={checksLabel}>
                      <SymbolView name={checks.icon} size={13} tintColorClassName={checks.tint} />
                    </View>
                  ) : null}
                  {review ? (
                    <View className="shrink-0" accessibilityLabel={review.accessibleLabel}>
                      <SymbolView name={review.icon} size={13} tintColorClassName={review.tint} />
                    </View>
                  ) : null}
                  {conflict ? (
                    <View className="shrink-0" accessibilityLabel={conflict.label}>
                      <SymbolView
                        name="exclamationmark.triangle"
                        size={13}
                        tintColorClassName="accent-danger-foreground"
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
            <ListRowSlot icon={status.icon} tint={status.tint} />
          </Pressable>
        </Menu>
      </View>
    );
  },
  (previous, next) =>
    pullRequestListRowsAreEqual(previous.item, next.item) &&
    previous.selected === next.selected &&
    previous.sidebar === next.sidebar &&
    previous.busy === next.busy &&
    previous.onSelect === next.onSelect &&
    previous.onAction === next.onAction &&
    previous.getActions === next.getActions,
);
