import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { useControlTheme } from "./useControlTheme";

const STROKE = 1.3;
const ARC = 280 / 360;

/** Still on purpose: the app draws no endless animation. The words beside it say "Working". */
export function WorkingRing({ size = 16 }: { readonly size?: number }) {
  const { colors } = useControlTheme();
  const radius = (size - STROKE) / 2;
  const length = 2 * Math.PI * radius;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={colors["--color-status-running"]}
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={[length * ARC, length * (1 - ARC)]}
        />
      </Svg>
    </View>
  );
}
