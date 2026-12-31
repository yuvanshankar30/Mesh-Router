import { requireNativeView } from "expo";
import { useWindowDimensions, View, type NativeSyntheticEvent, type ViewProps } from "react-native";

import { LARGE_TEXT_SCALE } from "../../lib/typography";
import { SegmentedControl as FlatSegmentedControl } from "./SegmentedControl.shared";
import { nativeSegmentedTrackColor, segmentedControlColors } from "./segmentedControlColors";
import { useControlTheme } from "./useControlTheme";
import type { SegmentedControlProps } from "./SegmentedControl.types";

export type { SegmentedControlProps } from "./SegmentedControl.types";

const NativeSegmentedControl = requireNativeView<
  ViewProps & {
    labels: string[];
    selectedIndex: number;
    trackColor: string;
    selectedColor: string;
    textColor: string;
    mutedColor: string;
    appearance: string;
    onSelectionChange: (event: NativeSyntheticEvent<{ index: number }>) => void;
  }
>("MeshNativeControls", "SegmentedControl");

export function SegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  const { colors, colorScheme, themeId } = useControlTheme();
  const { fontScale } = useWindowDimensions();
  // UIKit adds a gray fill over the sunken card track, and its labels never grow with the text.
  if (props.variant === "card" || fontScale >= LARGE_TEXT_SCALE)
    return <FlatSegmentedControl {...props} />;
  const { trackColor, selectedColor, selectedTextColor, mutedColor } = segmentedControlColors(
    colors,
    colorScheme,
    props.variant,
    "ios",
    themeId,
  );
  return (
    <View className={props.className}>
      <NativeSegmentedControl
        labels={props.options.map((option) => option.label)}
        selectedIndex={props.options.findIndex((option) => option.value === props.selected)}
        trackColor={nativeSegmentedTrackColor(trackColor, colorScheme)}
        selectedColor={selectedColor}
        textColor={selectedTextColor}
        mutedColor={mutedColor}
        appearance={colorScheme}
        onSelectionChange={({ nativeEvent }) => {
          const option = props.options[nativeEvent.index];
          if (option) props.onSelect(option.value);
        }}
        style={{ height: props.size === "compact" ? 32 : 36 }}
      />
    </View>
  );
}
