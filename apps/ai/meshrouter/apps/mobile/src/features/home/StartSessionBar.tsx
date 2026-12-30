import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { withUniwind } from "uniwind";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { ControlText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { setNewChatIntent } from "../../state/new-chat-intent";
import {
  START_FIELD_HEIGHT,
  TAB_FADE_HEIGHT,
  TAB_ROW_HEIGHT,
  type PhoneDockMetrics,
} from "../layout/workspace/phone-dock-metrics";
import { voiceInputAvailableAtom } from "../voice-input/VoiceInputProvider";

function Circle(props: {
  readonly icon: AppSymbolName;
  readonly size: number;
  readonly tintColorClassName: string;
}) {
  return (
    <View className="size-[36px] items-center justify-center rounded-full bg-secondary">
      <SymbolView
        name={props.icon}
        size={props.size}
        tintColorClassName={props.tintColorClassName}
        type="monochrome"
      />
    </View>
  );
}

/** Looks like the resting composer and opens a new chat, where the typing happens. */
export function StartSessionBar(props: {
  readonly dock: PhoneDockMetrics;
  readonly onStart: () => void;
}) {
  const gt = useGT();
  const voiceAvailable = useAtomValue(voiceInputAvailableAtom);
  const dark = useControlTheme().colorScheme === "dark";
  return (
    <View className="absolute inset-x-[16px] z-10" style={{ bottom: props.dock.startBottom }}>
      {/* Behind the content, as in the composer, so its rim does not move the buttons. */}
      <GlassSurface
        // Untinted, dark glass is lighter than the circles, which then look like holes.
        chrome={dark ? "none" : "default"}
        fallbackClassName="border border-input-border"
        tintColorClassName={dark ? "accent-screen/50" : undefined}
        pointerEvents="none"
        style={{ borderRadius: START_FIELD_HEIGHT / 2, position: "absolute", inset: 0 }}
      >
        {null}
      </GlassSurface>
      <View style={{ height: START_FIELD_HEIGHT }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Start a session`}
          accessibilityHint={gt`Opens a new chat`}
          testID="start-session"
          onPress={props.onStart}
          className="flex-1 flex-row items-center px-[10px] active:opacity-70"
        >
          <Circle icon="plus" size={22} tintColorClassName="accent-foreground" />
          <ControlText
            textRole="rowTitle"
            numberOfLines={1}
            className="ml-[13px] min-w-0 flex-1 text-foreground-muted"
          >
            {gt`Start a session`}
          </ControlText>
          {/* The microphone's place; it lies on top, as a button in a button cannot be reached. */}
          {voiceAvailable ? <View className="w-[44px]" /> : null}
          <Circle icon="arrow.up" size={21} tintColorClassName="accent-disabled" />
        </Pressable>
        {voiceAvailable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Start by voice`}
            testID="start-by-voice"
            onPress={() => {
              setNewChatIntent("dictation");
              props.onStart();
            }}
            className="absolute right-[50px] top-[6px] size-[44px] items-center justify-center active:opacity-70"
          >
            <Circle icon="mic" size={23} tintColorClassName="accent-foreground" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const percent = (part: number, whole: number) => `${((part / whole) * 100).toFixed(2)}%`;

/** The page's colour rising behind the start field, or behind the tabs alone without it. */
export function phoneDockFade(dock: PhoneDockMetrics, hasStartField: boolean) {
  if (!hasStartField) {
    const solid = dock.tabBottom + TAB_ROW_HEIGHT;
    const height = solid + TAB_FADE_HEIGHT;
    return { height, stops: [{ alpha: 1, at: percent(TAB_FADE_HEIGHT, height) }] };
  }
  const height = dock.fadeTop;
  return {
    height,
    stops: [
      { alpha: 0.55, at: percent(height - dock.startTop, height) },
      { alpha: 1, at: percent(height - dock.fadeSolid, height) },
    ],
  };
}

/** A plain View on purpose: Reanimated's drops the gradient. */
export const PhoneDockFade = withUniwind(
  function PhoneDockFadeView(props: {
    readonly dock: PhoneDockMetrics;
    readonly hasStartField: boolean;
    readonly color?: string;
  }) {
    const { color } = props;
    if (!color) return null;
    const { height, stops } = phoneDockFade(props.dock, props.hasStartField);
    const colors = [
      `${themeColorWithAlpha(color, 0)} 0%`,
      ...stops.map(({ alpha, at }) => `${themeColorWithAlpha(color, alpha)} ${at}`),
    ];
    return (
      <View
        pointerEvents="none"
        className="absolute inset-x-0 bottom-0 z-10"
        style={{
          height,
          experimental_backgroundImage: `linear-gradient(to bottom, ${colors.join(", ")})`,
        }}
      />
    );
  },
  { color: { fromClassName: "colorClassName", styleProperty: "accentColor" } },
);
