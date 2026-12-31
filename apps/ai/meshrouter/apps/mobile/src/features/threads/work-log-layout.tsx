import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, View } from "react-native";
import { THREAD_WORK_ROW_MIN_HEIGHT, type deriveThreadWorkLogSizing } from "../../lib/layout";

export function WorkLogBlock({
  children,
  layout = "standalone",
  continues = false,
}: {
  children: ReactNode;
  layout?: "standalone" | "group-header";
  continues?: boolean | undefined;
}) {
  return (
    <View className={continues || layout === "group-header" ? undefined : "mb-1"}>{children}</View>
  );
}

export function WorkLogRows({
  children,
  onLayout,
}: {
  children: ReactNode;
  onLayout?: ComponentProps<typeof View>["onLayout"];
}) {
  return (
    <View className="gap-px" onLayout={onLayout}>
      {children}
    </View>
  );
}

export function WorkLogIconSlot({ children }: { children: ReactNode }) {
  return (
    <View className="relative -ml-[2.5px] h-6 w-6 shrink-0 items-center justify-center">
      {children}
    </View>
  );
}

export function WorkLogPressable({
  children,
  rowSizing,
  trailing,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children" | "className" | "style" | "hitSlop"> & {
  children: ReactNode;
  rowSizing?: ReturnType<typeof deriveThreadWorkLogSizing>;
  trailing?: ReactNode;
}) {
  const pressable = (
    <Pressable {...props} hitSlop={4} className="rounded-md active:bg-subtle">
      <View
        className="flex-row items-center gap-1.5"
        style={{ minHeight: rowSizing?.estimatedRowHeight ?? THREAD_WORK_ROW_MIN_HEIGHT }}
      >
        {children}
      </View>
    </Pressable>
  );
  return trailing ? (
    <View className="flex-row items-center gap-2">
      <View className="min-w-0 flex-1">{pressable}</View>
      {trailing}
    </View>
  ) : (
    pressable
  );
}

export function WorkLogLabel({
  children,
  tone = "default",
  wrap = false,
  ellipsize = "tail",
}: {
  children: ReactNode;
  tone?: "default" | "danger" | "warning";
  wrap?: boolean;
  /** "middle" for a label ending in a file name. */
  ellipsize?: "tail" | "middle";
}) {
  return (
    <Text
      selectable={false}
      numberOfLines={wrap ? 0 : 1}
      ellipsizeMode={ellipsize}
      // No flex-1: the row's chevron follows the words instead of sitting at the far edge.
      className={cn(
        "min-w-0 shrink text-row-detail text-foreground-muted",
        tone === "danger" && "text-status-failed",
        tone === "warning" && "text-status-waiting",
      )}
    >
      {children}
    </Text>
  );
}
