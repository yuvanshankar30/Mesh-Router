import type { ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { lineLimit } from "../../lib/lineLimit";

const SPACE_ABOVE = {
  /** Under the screen's title. */
  none: "",
  /** Inside a section, right under its label. */
  group: "pt-[14px]",
  section: "pt-[34px]",
} as const;

/** The quiet label over a part of the phone's chat list. With `fold` it opens and closes it. */
export function SessionSectionHeading(props: {
  readonly title: string;
  readonly accessibilityLabel?: string;
  readonly space?: keyof typeof SPACE_ABOVE;
  /** Between the title and the chevron, such as a count. */
  readonly detail?: ReactNode;
  /** Beside the label, with its own touches. */
  readonly trailing?: ReactNode;
  readonly fold?: {
    readonly collapsed: boolean;
    readonly hint?: string;
    readonly disabled?: boolean | undefined;
    readonly onPress: () => void;
  };
}) {
  const { fontScale } = useWindowDimensions();
  const { fold } = props;
  const label = {
    accessibilityLabel: props.accessibilityLabel ?? props.title,
    accessibilityRole: "header",
    className: "min-w-0 flex-1 flex-row items-center gap-[6px] pb-[10px]",
  } as const;
  const content = (
    <>
      <AppText
        textRole="rowDetail"
        numberOfLines={lineLimit(1, fontScale)}
        className="shrink text-foreground-muted"
      >
        {props.title}
      </AppText>
      {props.detail}
    </>
  );
  return (
    <View className={cn("flex-row items-center px-[24px]", SPACE_ABOVE[props.space ?? "section"])}>
      {fold ? (
        <Pressable
          {...label}
          accessibilityHint={fold.hint}
          accessibilityState={{ disabled: fold.disabled, expanded: !fold.collapsed }}
          disabled={fold.disabled}
          // The label is 30pt tall; with the space above it a touch has 44pt.
          hitSlop={{ top: 14 }}
          onPress={fold.onPress}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          {content}
          <SymbolView
            name="chevron.down"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
            style={{ transform: [{ rotate: fold.collapsed ? "-90deg" : "0deg" }] }}
          />
        </Pressable>
      ) : (
        <View accessible {...label}>
          {content}
        </View>
      )}
      {props.trailing}
    </View>
  );
}
