import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { ChangeRequestTerminology } from "@meshrouter/client-runtime/source-control-clients";
import type { PullRequestActor } from "@meshrouter/contracts/pullRequest";
import IconAlertTriangle from "@tabler/icons-react-native/IconAlertTriangle";
import { Image } from "expo-image";
import { useGT, select } from "gt-react-native";
import { Fragment, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { DiffCounts } from "../../components/ui/DiffCounts";
import { cn } from "../../lib/cn";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { EmptyState } from "../../components/ui/EmptyState";

export function PullRequestReadStatus(props: {
  readonly pending: boolean;
  readonly error: string | null;
  readonly terminology: ChangeRequestTerminology;
  readonly onOpenSettings?: () => void;
}) {
  const gt = useGT();
  return props.pending ? (
    <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
  ) : props.error ? (
    <EmptyState
      title={gt`Couldn't load this ${select(
        { term: changeRequestTermKind(props.terminology) },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}`}
      detail={props.error}
      {...(props.onOpenSettings === undefined
        ? {}
        : { actionLabel: gt`Open settings`, onAction: props.onOpenSettings })}
      variant="plain"
    />
  ) : null;
}

export function PullRequestConflictBadge(props: { readonly surfaceClassName: string }) {
  const { color } = useResolveClassNames("text-danger-foreground");
  const { color: surface } = useResolveClassNames(props.surfaceClassName);
  return (
    <View pointerEvents="none" className="absolute -right-1 -bottom-1">
      <IconAlertTriangle size={15} strokeWidth={2.5} color={surface} fill={surface} />
      <View className="absolute inset-0">
        <IconAlertTriangle size={15} strokeWidth={2.5} color={color} />
      </View>
    </View>
  );
}

export function PullRequestAvatar(props: {
  readonly actor: PullRequestActor | null;
  readonly size?: number;
}) {
  const size = props.size ?? 24;
  return props.actor?.avatarUrl ? (
    <Image
      source={{ uri: props.actor.avatarUrl }}
      recyclingKey={props.actor.avatarUrl}
      accessibilityLabel={props.actor.login}
      style={{ width: size, height: size, borderRadius: size / 2 }}
      cachePolicy="memory-disk"
    />
  ) : (
    <View
      className="items-center justify-center rounded-full bg-grouped-card"
      style={{ width: size, height: size }}
    >
      <Text className="font-mesh-medium text-foreground-muted" style={{ fontSize: size * 0.45 }}>
        {props.actor ? [...props.actor.login][0]?.toUpperCase() : "?"}
      </Text>
    </View>
  );
}

export function PullRequestDiffStats(props: {
  readonly additions: number;
  readonly deletions: number;
  readonly compact?: boolean;
}) {
  return (
    <DiffCounts
      additions={props.additions}
      deletions={props.deletions}
      size={props.compact ? "small" : "row"}
    />
  );
}

/** The state glyph at the right of a pull request or issue row. */
export function ListRowSlot(props: { readonly icon: AppSymbolName; readonly tint: string }) {
  // With large text it lines up with the title's first line instead of the row's middle.
  const large = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  return (
    <View className={cn("w-[24px] items-center", large ? "self-start pt-2" : "self-center")}>
      <SymbolView name={props.icon} size={14} tintColorClassName={props.tint} />
    </View>
  );
}

/** The grey line under a row's title. Only its first part may be cut. */
export function ListRowDetailLine(props: {
  readonly parts: readonly string[];
  readonly tail: ReactNode;
  readonly textClassName: string;
  readonly dotClassName: string;
}) {
  const large = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  const dot = <View className={cn("mx-[7px] size-[3px] rounded-full", props.dotClassName)} />;
  return (
    <View className={cn("flex-row items-center", large && "flex-wrap")}>
      {props.parts.map((part, index) => (
        <Fragment key={part}>
          {index === 0 ? (
            <Text
              textRole="rowDetail"
              numberOfLines={1}
              className={cn("shrink", props.textClassName)}
            >
              {part}
            </Text>
          ) : (
            <View className="shrink-0 flex-row items-center">
              {dot}
              <Text textRole="rowDetail" className={cn("tabular-nums", props.textClassName)}>
                {part}
              </Text>
            </View>
          )}
        </Fragment>
      ))}
      <View className="shrink-0 flex-row items-center">
        {dot}
        {props.tail}
      </View>
    </View>
  );
}
