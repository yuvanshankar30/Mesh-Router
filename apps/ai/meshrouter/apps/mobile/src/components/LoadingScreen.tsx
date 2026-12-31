import { useEffect, useState } from "react";
import { Animated, StatusBar, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";

import { AppText as Text } from "./ui/AppText";
import { useWaitShown } from "../lib/useWaitShown";
import { BrandMark } from "./BrandMark";

const FADE_MS = 150;

export function LoadingScreen(props: {
  readonly message: string;
  readonly embedded?: boolean;
  readonly messagePlacement?: "above-spinner" | "below-spinner";
}) {
  const { themeAppearance: colorScheme } = useAppearancePreferences();
  const insets = useSafeAreaInsets();
  const messagePlacement = props.messagePlacement ?? "below-spinner";
  // A page that opens at once shows only its background first, not a flash of the mark.
  const shown = useWaitShown();
  const [opacity] = useState(() => new Animated.Value(0));
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- runs the Animated opacity fade and stops it on cleanup
  useEffect(() => {
    if (!shown) return;
    const fade = Animated.timing(opacity, {
      duration: FADE_MS,
      toValue: 1,
      useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [opacity, shown]);

  return (
    <View
      className={props.embedded ? "flex-1" : "flex-1 bg-screen"}
      style={{ paddingTop: props.embedded ? 0 : insets.top }}
    >
      <StatusBar barStyle={colorScheme === "dark" ? "light-content" : "dark-content"} />
      <Animated.View
        accessibilityElementsHidden={!shown}
        importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
        className="flex-1 items-center justify-center gap-5 px-6"
        style={{ opacity }}
      >
        <BrandMark compact />
        {messagePlacement === "above-spinner" ? (
          <Text className="font-mesh-medium text-lg text-foreground">{props.message}</Text>
        ) : null}
        <AppActivityIndicator size="large" />
        {messagePlacement === "below-spinner" ? (
          <Text className="font-mesh-medium text-lg text-foreground">{props.message}</Text>
        ) : null}
      </Animated.View>
    </View>
  );
}
