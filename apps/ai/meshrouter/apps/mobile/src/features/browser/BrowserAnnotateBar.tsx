import { MARK_COLORS } from "@t3tools/client-runtime/preview/annotation-marks";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { type ReactNode } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { ControlText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import { cn } from "../../lib/cn";
import type { AnnotateCommand, AnnotateState, AnnotateTool } from "./preview-stream-marks";

/** The tools for marking up a streamed page. The marks themselves live in the page view. */
export function BrowserAnnotateBar({
  state,
  notice,
  busy,
  onCommand,
  onClose,
}: {
  readonly state: AnnotateState | null;
  /** What just happened to the marks, in place of the hint. */
  readonly notice: string | null;
  readonly busy: boolean;
  readonly onCommand: (command: AnnotateCommand) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const stacked = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  const insets = useSafeAreaInsets();
  const tools: ReadonlyArray<{ tool: AnnotateTool; icon: AppSymbolName; label: string }> = [
    ...(state?.supported
      ? [{ tool: "inspect" as const, icon: "target" as const, label: gt`Inspect element` }]
      : []),
    {
      tool: "draw",
      icon: "pencil",
      label: gt({ context: "drawing tool, freehand pen" })`Draw`,
    },
    { tool: "box", icon: "square", label: gt({ context: "drawing tool, rectangle" })`Box` },
    { tool: "arrow", icon: "arrow.up.right", label: gt`Arrow` },
    { tool: "text", icon: "textformat", label: gt`Text note` },
  ];
  const colorLabels: Record<(typeof MARK_COLORS)[number], string> = {
    "#ef4444": gt({ context: "stroke color" })`Red`,
    "#f59e0b": gt({ context: "stroke color" })`Orange`,
    "#22c55e": gt({ context: "stroke color" })`Green`,
    "#ffffff": gt({ context: "stroke color" })`White`,
    "#000000": gt({ context: "stroke color" })`Black`,
  };
  const hint =
    state?.tool === "inspect"
      ? gt`Tap an element to mark it. Drag to scroll.`
      : state?.tool === "text"
        ? gt`Tap where the note goes.`
        : gt`Drag on the page to draw.`;
  const selected = notice ? null : (state?.selected ?? null);
  const off = busy || state === null;

  return (
    <View
      accessibilityRole="toolbar"
      accessibilityLabel={gt`Annotation tools`}
      className="border-t border-border bg-sheet pt-2"
      style={{ paddingBottom: Math.max(8, insets.bottom) }}
    >
      <View className={cn("flex-row items-center gap-1 px-3", stacked ? "flex-wrap" : "h-11")}>
        <View
          className={cn(
            "flex-row items-center gap-1",
            stacked ? "w-full min-h-11" : "min-w-0 flex-1",
          )}
        >
          {selected ? (
            <>
              <ControlText
                numberOfLines={stacked ? undefined : 1}
                className="min-w-0 flex-1 font-mono text-xs text-foreground"
              >
                {selected.label}
              </ControlText>
              {selected.selector ? (
                <BarButton
                  icon="doc.on.doc"
                  label={gt`Copy selector`}
                  onPress={() =>
                    void Clipboard.setStringAsync(selected.selector).catch(() => undefined)
                  }
                />
              ) : null}
              <BarButton
                icon="xmark.circle"
                label={gt({ context: "verb, removes a mark" })`Remove`}
                disabled={off}
                onPress={() => onCommand({ do: "remove", id: selected.id })}
              />
            </>
          ) : (
            <ControlText
              accessibilityLiveRegion="polite"
              numberOfLines={stacked ? undefined : 2}
              className="min-w-0 flex-1 text-xs text-foreground-muted"
            >
              {notice ?? hint}
            </ControlText>
          )}
        </View>
        <Button
          label={gt`Attach to chat`}
          tone="primary"
          size="compact"
          disabled={off}
          onPress={() => onCommand({ do: "picture", purpose: "attach" })}
        />
        <BarButton icon="xmark" label={gt`Stop annotating`} onPress={onClose} />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ alignItems: "center", paddingHorizontal: 8 }}
      >
        {tools.map(({ tool, icon, label }) => (
          <BarButton
            key={tool}
            icon={icon}
            label={label}
            selected={state?.tool === tool}
            disabled={off}
            onPress={() => onCommand({ do: "tool", tool })}
          />
        ))}
        <Divider />
        <BarButton
          icon="arrow.uturn.backward"
          label={gt`Undo`}
          disabled={off || !state.canUndo}
          onPress={() => onCommand({ do: "undo" })}
        />
        <BarButton
          icon="arrow.uturn.forward"
          label={gt`Redo`}
          disabled={off || !state.canRedo}
          onPress={() => onCommand({ do: "redo" })}
        />
        <BarButton
          icon="trash"
          label={gt`Clear marks`}
          disabled={off || !state.hasMarks}
          onPress={() => onCommand({ do: "clear" })}
        />
        <Divider />
        {MARK_COLORS.map((color) => (
          <BarButton
            key={color}
            label={colorLabels[color]}
            selected={state?.color === color}
            disabled={off}
            onPress={() => onCommand({ do: "color", color })}
          >
            <View
              className="size-5 rounded-full border border-foreground/40"
              style={{ backgroundColor: color }}
            />
          </BarButton>
        ))}
        <Divider />
        <BarButton
          icon="photo"
          label={gt`Copy picture`}
          disabled={off}
          onPress={() => onCommand({ do: "picture", purpose: "copy" })}
        />
      </ScrollView>
    </View>
  );
}

function Divider() {
  return <View className="mx-1 h-6 w-px bg-border" />;
}

function BarButton(props: {
  readonly label: string;
  readonly icon?: AppSymbolName;
  readonly children?: ReactNode;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected ?? false, disabled: props.disabled ?? false }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "h-11 w-11 items-center justify-center rounded-full android:h-12 android:w-12",
        props.selected && "bg-subtle-strong",
        props.disabled && "opacity-40",
      )}
    >
      {props.icon ? (
        <SymbolView
          name={props.icon}
          size={18}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      ) : (
        props.children
      )}
    </Pressable>
  );
}
