import type { ReactNode } from "react";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { AppText } from "./AppText";

const ICON_TINTS = {
  default: "accent-icon-muted",
  warning: "accent-status-waiting",
  danger: "accent-status-failed",
} as const;

/** The one card for everything an agent asks of a person in a chat. */
export function RequestCard(props: {
  readonly icon: AppSymbolName;
  readonly title: string;
  readonly tone?: keyof typeof ICON_TINTS;
  readonly children: ReactNode;
  /** The buttons, under the body. */
  readonly actions?: ReactNode;
}) {
  return (
    <View className="gap-[12px] rounded-[20px] border-continuous bg-grouped-card p-[16px]">
      <View className="flex-row items-center gap-[8px]">
        <SymbolView
          name={props.icon}
          size={18}
          tintColorClassName={ICON_TINTS[props.tone ?? "default"]}
          type="monochrome"
        />
        <AppText
          textRole="rowTitle"
          accessibilityRole="header"
          className="min-w-0 flex-1 font-mesh-medium text-foreground"
        >
          {props.title}
        </AppText>
      </View>
      {props.children}
      {props.actions}
    </View>
  );
}
