import type { EnvironmentMachineKind } from "@meshrouter/contracts/environment";
import { View } from "react-native";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";

import { statusDotAccessibilityProps } from "../../lib/accessibility";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha, type MobileThemeVariables } from "../../lib/mobileTheme";

export type ConnectionStatusDotState = RemoteClientConnectionState;

function statusDotTone(
  state: ConnectionStatusDotState,
  theme: MobileThemeVariables,
): {
  readonly dotColor: string;
  readonly haloColor: string;
} {
  switch (state) {
    case "available":
    case "unsupported":
      return {
        dotColor: theme["--color-icon-muted"],
        haloColor: themeColorWithAlpha(theme["--color-icon-muted"], 0.42),
      };
    case "connected":
      return {
        dotColor: theme["--color-status-online"],
        haloColor: themeColorWithAlpha(theme["--color-status-online"], 0.48),
      };
    case "connecting":
    case "reconnecting":
      return {
        dotColor: theme["--color-warning-foreground"],
        haloColor: themeColorWithAlpha(theme["--color-warning-foreground"], 0.5),
      };
    case "offline":
    case "error":
      return {
        dotColor: theme["--color-danger-foreground"],
        haloColor: themeColorWithAlpha(theme["--color-danger-foreground"], 0.48),
      };
  }
}

export function ConnectionStatusDot(props: {
  readonly state: ConnectionStatusDotState;
  readonly pulse: boolean;
  readonly size?: number;
  readonly accessibilityLabel?: string;
}) {
  const { themeVariables } = useAppearancePreferences();
  const tone = statusDotTone(props.state, themeVariables);
  const dotSize = props.size ?? 10;
  const haloSize = dotSize + 4;
  const containerSize = haloSize + 4;
  const a11yProps = statusDotAccessibilityProps(props.accessibilityLabel);

  return (
    <View
      {...a11yProps}
      style={{
        width: containerSize,
        height: containerSize,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {/* Looping Reanimated updates can starve React commits while commit pausing is disabled. */}
      {props.pulse ? (
        <View
          style={{
            position: "absolute",
            width: haloSize,
            height: haloSize,
            borderRadius: haloSize / 2,
            backgroundColor: tone.haloColor,
            opacity: 0.3,
          }}
        />
      ) : null}
      <View
        style={{
          width: dotSize,
          height: dotSize,
          borderRadius: dotSize / 2,
          backgroundColor: tone.dotColor,
        }}
      />
    </View>
  );
}

/** A computer's own icon with its connection dot on the corner; muted and bare while away. */
export function EnvironmentConnectionIcon(props: {
  readonly kind: EnvironmentMachineKind;
  readonly state: ConnectionStatusDotState;
}) {
  const { state } = props;
  const away = state === "offline" || state === "available" || state === "unsupported";
  return (
    <View className="size-[24px] items-center justify-center">
      <EnvironmentMachineSymbol
        kind={props.kind}
        size={24}
        tintColorClassName={state === "connected" ? "accent-foreground" : "accent-icon-muted"}
      />
      {away ? null : (
        <View className="absolute top-[-0.5px] right-[-2.5px]">
          <ConnectionStatusDot
            state={state}
            pulse={state === "connecting" || state === "reconnecting"}
            size={6}
          />
        </View>
      )}
    </View>
  );
}
