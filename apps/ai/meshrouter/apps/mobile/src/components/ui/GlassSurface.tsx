import { GlassView, isGlassEffectAPIAvailable } from "expo-glass-effect";
import { useSyncExternalStore, type ReactNode, type Ref } from "react";
import {
  AccessibilityInfo,
  Platform,
  View,
  type ColorValue,
  type ViewInstance,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { withUniwind } from "uniwind";

import { MOBILE_SHAPE } from "../../lib/designTokens";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { GlassBackdrop } from "./GlassBackdrop";

// Explicit mappings keep the native glassEffectStyle enum out of style-array conversion.
const ThemedGlassView = withUniwind(GlassView, {
  style: { fromClassName: "className" },
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

let reduceTransparency = false;

function subscribeReduceTransparency(onChange: () => void) {
  const update = (enabled: boolean) => {
    reduceTransparency = enabled;
    onChange();
  };
  const subscription = AccessibilityInfo.addEventListener("reduceTransparencyChanged", update);
  void AccessibilityInfo.isReduceTransparencyEnabled().then(update);
  return () => subscription.remove();
}

const readReduceTransparency = () => reduceTransparency;

interface GlassSurfaceProps extends ViewProps {
  readonly ref?: Ref<ViewInstance>;
  readonly children: ReactNode;
  readonly glassEffectStyle?: "clear" | "regular" | "none";
  // null leaves UIKit's material untinted instead of applying the theme tint.
  readonly tintColor?: ColorValue | null;
  readonly tintColorClassName?: string;
  readonly chrome?: "default" | "none";
  /** Blurs what is behind a translucent colour; without it the fallback is a plain surface. */
  readonly fallbackColor?: ColorValue;
  /** Classes for the fallback, and for glass on a light page. */
  readonly fallbackClassName?: string;
}

export function GlassSurface({
  ref,
  children,
  glassEffectStyle = "regular",
  chrome = "default",
  tintColor,
  tintColorClassName,
  fallbackColor,
  fallbackClassName,
  className,
  style,
  ...props
}: GlassSurfaceProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";
  const opaque = useSyncExternalStore(
    subscribeReduceTransparency,
    readReduceTransparency,
    readReduceTransparency,
  );
  const supportsGlass = Platform.OS === "ios" && !opaque && isGlassEffectAPIAvailable();
  const surfaceStyle: ViewStyle = {
    borderRadius: MOBILE_SHAPE.glass,
    overflow: "hidden",
  };

  const borderClassName = cn(
    chrome === "none" ? "border-0 border-transparent" : "border border-input-border",
    fallbackClassName,
  );

  if (supportsGlass) {
    return (
      <ThemedGlassView
        {...props}
        ref={ref}
        className={cn(
          // UIKit's own rim shows on a dark page; on a light one the glass melts into it.
          isDarkMode ? "border-0 border-transparent" : borderClassName,
          chrome === "none" ? "bg-transparent" : "bg-glass-surface",
          className,
        )}
        glassEffectStyle={glassEffectStyle}
        tintColor={tintColor == null ? undefined : String(tintColor)}
        tintColorClassName={
          tintColorClassName ?? (tintColor === undefined ? "accent-glass-tint" : undefined)
        }
        colorScheme={isDarkMode ? "dark" : "light"}
        style={[surfaceStyle, style]}
      >
        {children}
      </ThemedGlassView>
    );
  }

  return (
    <View
      {...props}
      ref={ref}
      className={cn(
        borderClassName,
        className,
        // Last, so a caller's transparent glass never leaves the fallback see-through.
        fallbackColor === undefined && "bg-card",
      )}
      style={[surfaceStyle, style]}
    >
      {fallbackColor === undefined ? null : <GlassBackdrop fallbackColor={fallbackColor} />}
      {children}
    </View>
  );
}
