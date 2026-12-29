import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  usageRing,
  withReadableLimits,
} from "@t3tools/shared/usageLimits";
import { useMessages } from "gt-react-native";
import { use } from "react";
import { Pressable, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { gateSessionAtom } from "../../gate/session";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { environmentPresentations } from "../../state/presentation";
import { useAtomValueWhileVisible } from "./home-route-visibility";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useRefreshLimits } from "../usage/UsageLimitsSection";
import { useScaledTextRole, useTextScale } from "../settings/appearance/useScaledTextRole";
import {
  accountUsageAccessibility,
  accountUsageBarHeight,
  accountUsagePercentText,
} from "./accountUsageBarPresentation";

export function useAccountUsageBarHeight(): number {
  return accountUsageBarHeight(useScaledTextRole("body").lineHeight, useTextScale());
}

const RING_SIZE = 22;
const RING_STROKE = 3;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The signed-in account's email, or null when there is none to show. */
export function useAccountEmail(): string | null {
  return useAtomValue(gateSessionAtom, (session) =>
    session.state === "signed-in" ? session.email : null,
  );
}

/** The account's used percent, or null when there is no data to show. */
export function useAccountUsage(active: boolean): number | null {
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  // Reads limits, and refreshes them, as the Usage tab does.
  const { now } = useRefreshLimits(null, active);
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    active && tabActive,
  );
  if (!active) return null;
  const ring = usageRing(
    collectLimitPools(collectLimitAccounts(withReadableLimits(presentations)), now),
  );
  return ring?.usedPercent ?? null;
}

/** "jordan123@example.com" shows as "Jordan". */
export function accountName(email: string): string {
  const local = email.split("@")[0] ?? "";
  const name = local.replace(/\d+$/, "") || local;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function UsageRing(props: { readonly usedPercent: number }) {
  const used = Math.min(100, Math.max(0, props.usedPercent));
  const track = useResolveClassNames("text-border").color;
  const arc = useResolveClassNames(
    used >= 95
      ? "text-danger-foreground"
      : used >= 80
        ? "text-warning-foreground"
        : "text-adaptive-sky-600-400",
  ).color;
  const circle = {
    cx: RING_SIZE / 2,
    cy: RING_SIZE / 2,
    r: RING_RADIUS,
    strokeWidth: RING_STROKE,
    fill: "none",
  } as const;
  return (
    <Svg
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      width={RING_SIZE}
      height={RING_SIZE}
    >
      <Circle {...circle} stroke={track} />
      {used > 0 ? (
        <Circle
          {...circle}
          stroke={arc}
          strokeDasharray={`${(RING_LENGTH * used) / 100} ${RING_LENGTH}`}
          // Starts at the top rather than at three o'clock.
          transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
        />
      ) : null}
    </Svg>
  );
}

/** The account and its usage, fixed above the tab bar; opens the Usage tab. */
export function AccountUsageBar(props: {
  readonly email: string;
  readonly usedPercent: number | null;
  readonly bottom: number;
}) {
  const m = useMessages();
  const height = useAccountUsageBarHeight();
  const selectTab = useSelectWorkspaceTab();
  const name = accountName(props.email);
  return (
    // Down to the screen's edge, so no chat shows between this row and the tab bar.
    <View
      className="absolute inset-x-0 bottom-0 border-t border-border-subtle bg-screen"
      style={{ paddingBottom: props.bottom }}
    >
      <Pressable
        {...accountUsageAccessibility(name, props.usedPercent, m)}
        accessibilityRole="button"
        className="flex-row items-center gap-3 px-5"
        onPress={() => selectTab("usage")}
        style={({ pressed }) => ({
          height,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <View className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong">
          {/* One letter in a fixed circle; the whole name is beside it. */}
          <Text className="text-sm font-t3-medium text-foreground" maxFontSizeMultiplier={1.4}>
            {props.email.charAt(0).toUpperCase()}
          </Text>
        </View>
        <Text
          className="min-w-0 flex-1 text-base text-foreground"
          adjustsFontSizeToFit
          numberOfLines={1}
        >
          {name}
        </Text>
        {props.usedPercent === null ? null : (
          <View className="flex-row items-center gap-1.5">
            <Text textRole="label" className="shrink-0 tabular-nums text-foreground-muted">
              {accountUsagePercentText(props.usedPercent)}
            </Text>
            <UsageRing usedPercent={props.usedPercent} />
          </View>
        )}
      </Pressable>
    </View>
  );
}
