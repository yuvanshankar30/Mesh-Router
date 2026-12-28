import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";

/** A quiet title over plain rows. A hairline parts it from the section above. */
export function DetailSection(props: {
  /** Text, or a control that stands in for the title. */
  readonly title: ReactNode;
  readonly trailing?: ReactNode;
  readonly first?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <View className="pb-2">
      {props.first ? null : (
        <View className="mx-4 bg-border" style={{ height: StyleSheet.hairlineWidth }} />
      )}
      {typeof props.title === "string" ? (
        <View className="min-h-11 flex-row items-center justify-between gap-3 px-4 pt-2">
          <Text
            textRole="footnote"
            accessibilityRole="header"
            className="min-w-0 shrink font-t3-medium text-foreground-muted"
          >
            {props.title}
          </Text>
          {props.trailing}
        </View>
      ) : (
        props.title
      )}
      {props.children}
    </View>
  );
}

/** One icon and one line. `trailing` sits outside the pressable, so it can be its own button. */
export function DetailRow(props: {
  readonly icon?: AppSymbolName;
  /** Drawn in the icon column instead of `icon`. */
  readonly leading?: ReactNode;
  readonly label: string;
  /** Which end of a long label to keep: paths and names keep both ends. */
  readonly ellipsize?: "middle" | "tail";
  /** Extra space before the row's content, for helpers nested under others. */
  readonly indent?: number;
  readonly detail?: ReactNode;
  readonly trailing?: ReactNode;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly onPress?: (() => void) | undefined;
}) {
  const content = (
    <View
      className="min-h-11 flex-row items-center gap-3 px-4 py-1.5"
      style={{ paddingLeft: 16 + (props.indent ?? 0) }}
    >
      {props.icon || props.leading ? (
        <View className="size-5 items-center justify-center">
          {props.icon ? (
            <SymbolView
              name={props.icon}
              size={Platform.OS === "android" ? 20 : 19}
              tintColorClassName="accent-icon"
              type="monochrome"
            />
          ) : (
            props.leading
          )}
        </View>
      ) : null}
      <Text
        textRole="body"
        numberOfLines={1}
        ellipsizeMode={props.ellipsize ?? "tail"}
        className="min-w-0 flex-1 text-foreground"
      >
        {props.label}
      </Text>
      {typeof props.detail === "string" ? <DetailText>{props.detail}</DetailText> : props.detail}
    </View>
  );
  return (
    <View className="flex-row items-center">
      {props.onPress ? (
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={props.accessibilityLabel}
          accessibilityState={{ disabled: Boolean(props.disabled) }}
          disabled={props.disabled}
          onPress={props.onPress}
          className={cn("min-w-0 flex-1 active:bg-row-hover", props.disabled && "opacity-45")}
        >
          {content}
        </RowPressable>
      ) : (
        <View accessible accessibilityLabel={props.accessibilityLabel} className="min-w-0 flex-1">
          {content}
        </View>
      )}
      {props.trailing}
    </View>
  );
}

export function DetailText(props: { readonly children: ReactNode; readonly danger?: boolean }) {
  return (
    <Text
      textRole="footnote"
      numberOfLines={1}
      className={cn(
        "max-w-[55%] shrink tabular-nums",
        props.danger ? "text-danger-foreground" : "text-foreground-muted",
      )}
    >
      {props.children}
    </Text>
  );
}

/** Added and removed line counts. */
export function DetailDiffStat(props: { readonly additions: string; readonly deletions: string }) {
  return (
    <Text textRole="footnote" className="shrink-0 tabular-nums">
      <Text textRole="footnote" className="text-adaptive-emerald-600-400">
        +{props.additions}
      </Text>
      <Text textRole="footnote" className="text-danger-foreground">
        {" "}
        −{props.deletions}
      </Text>
    </Text>
  );
}

export function DetailIconButton(props: {
  readonly icon: AppSymbolName;
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "size-11 items-center justify-center active:opacity-60",
        props.disabled && "opacity-45",
      )}
    >
      <SymbolView name={props.icon} size={16} tintColorClassName="accent-icon" type="monochrome" />
    </Pressable>
  );
}

/** A section's own action, beside its quiet title. */
export function DetailSectionAction(props: {
  readonly label: string;
  readonly loading?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: Boolean(props.loading) }}
      disabled={props.loading}
      onPress={props.onPress}
      hitSlop={12}
      className="shrink-0 active:opacity-60"
    >
      <Text textRole="footnote" className="font-t3-medium text-primary-text">
        {props.label}
      </Text>
    </Pressable>
  );
}
