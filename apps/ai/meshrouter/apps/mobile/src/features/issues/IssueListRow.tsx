import type { EnvironmentIssueEntry } from "@meshrouter/client-runtime/issue-list";
import { issueKeyIncludesScope } from "@meshrouter/client-runtime/issue-presentation";
import { useGT, plural, part } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { ListRowLabel } from "../pull-requests/PullRequestListRow";
import {
  ListRowDetailLine,
  ListRowSlot,
  PullRequestAvatar,
} from "../pull-requests/PullRequestPresentation";
import {
  selectedThreadRowColors,
  THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE,
  THREAD_LIST_SIDEBAR_ROW_STYLE,
} from "../threads/thread-list-row-appearance";
import { issueStatus } from "./issuePresentation";

export const IssueListRow = memo(function IssueListRow(props: {
  readonly item: EnvironmentIssueEntry;
  readonly onSelect: (item: EnvironmentIssueEntry) => void;
  readonly selected: boolean;
  readonly sidebar: boolean;
}) {
  const gt = useGT();
  const { item } = props;
  const foreground = props.selected
    ? selectedThreadRowColors.foregroundClassName
    : props.sidebar
      ? "text-drawer-foreground"
      : "text-foreground";
  const muted = props.selected
    ? selectedThreadRowColors.mutedForegroundClassName
    : props.sidebar
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted";
  const mutedDot = props.selected
    ? "bg-thread-selected-foreground-muted"
    : props.sidebar
      ? "bg-drawer-foreground-muted"
      : "bg-foreground-muted";
  const status = issueStatus(item.state);
  return (
    <View style={props.sidebar ? THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={[
          gt`Issue ${{ key: item.displayKey }}`,
          item.title,
          status.label,
          gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
          item.labels.length ? item.labels.map((label) => label.name).join(", ") : null,
          item.commentCount
            ? gt`${plural(
                { count: item.commentCount },
                {
                  one: part`${{ count: item.commentCount }} comment`,
                  other: part`${{ count: item.commentCount }} comments`,
                },
              )}`
            : null,
        ]
          .filter(Boolean)
          .join(", ")}
        onPress={() => props.onSelect(item)}
        style={props.sidebar ? THREAD_LIST_SIDEBAR_ROW_STYLE : undefined}
        className={cn(
          "flex-row overflow-hidden",
          !props.sidebar && "gap-[16px] px-[24px] py-[13px] active:bg-row-hover",
          props.sidebar && "gap-3 bg-drawer",
          props.sidebar && !props.selected && "active:bg-thread-hover",
          props.selected && "bg-thread-selected",
        )}
      >
        <View className="min-w-0 flex-1 gap-[3px]">
          <Text textRole="rowTitle" className={foreground} numberOfLines={2}>
            {item.title}
          </Text>
          <ListRowDetailLine
            parts={issueKeyIncludesScope(item) ? [item.displayKey] : [item.scope, item.displayKey]}
            textClassName={muted}
            dotClassName={mutedDot}
            tail={
              <Text textRole="rowDetail" className={cn("tabular-nums", muted)}>
                <RelativeTime timestamp={item.updatedAt} />
              </Text>
            }
          />
          {item.author || item.labels.length > 0 || item.commentCount > 0 ? (
            <View className="min-h-[20px] flex-row items-center gap-1.5">
              {item.author ? <PullRequestAvatar actor={item.author} size={16} /> : null}
              {item.labels.slice(0, 2).map((label) => (
                <ListRowLabel key={label.name} label={label} textClassName={muted} />
              ))}
              {item.labels.length > 2 ? (
                <Text className={cn("shrink-0 text-2xs", muted)}>+{item.labels.length - 2}</Text>
              ) : null}
              {item.commentCount > 0 ? (
                <View className="shrink-0 flex-row items-center gap-1">
                  <SymbolView name="bubble.left" size={12} tintColorClassName="accent-icon-muted" />
                  <Text className={cn("text-2xs tabular-nums", muted)}>{item.commentCount}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
        <ListRowSlot icon={status.icon} tint={status.tint} />
      </Pressable>
    </View>
  );
});
