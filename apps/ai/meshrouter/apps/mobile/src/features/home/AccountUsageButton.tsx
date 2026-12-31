import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  withReadableLimits,
} from "@meshrouter/shared/usageLimits";
import { useMessages } from "gt-react-native";
import { use } from "react";
import { Pressable } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Toolbar } from "../../components/ui/Toolbar";
import { gateSessionAtom } from "../../gate/session";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { environmentPresentations } from "../../state/presentation";
import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { WORKSPACE_TAB_LABELS } from "../layout/workspace/navigation-tabs";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useRefreshLimits } from "../usage/UsageLimitsSection";
import {
  accountDisplayName,
  accountUsageAccessibility,
  accountUsageArc,
  type LowestAccountLimit,
  lowestAccountLimit,
} from "./accountUsagePresentation";
import { useAtomValueWhileVisible } from "./home-route-visibility";

const ARC_SIZE = 34;
const ARC_STROKE = 2;
const ARC_RADIUS = (ARC_SIZE - ARC_STROKE) / 2;
const ARC_LENGTH = 2 * Math.PI * ARC_RADIUS;

/** The signed-in account's email, or null when there is none to show. */
function useAccountEmail(): string | null {
  return useAtomValue(gateSessionAtom, (session) =>
    session.state === "signed-in" ? session.email || null : null,
  );
}

/** The tightest limit of any one account, or null when there is no data to show. */
function useAccountUsage(): LowestAccountLimit | null {
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  // Nobody opened the limits here, so the computer may put these reads off.
  const { now } = useRefreshLimits(null, "timer");
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    tabActive,
  );
  return lowestAccountLimit(
    collectLimitPools(collectLimitAccounts(withReadableLimits(presentations)), now),
  );
}

function UsageArc(props: { readonly tone: "low" | "critical"; readonly percent: number }) {
  const color = useResolveClassNames(
    props.tone === "critical" ? "text-status-failed" : "text-status-waiting-dot",
  ).color;
  return (
    <Svg
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      width={ARC_SIZE}
      height={ARC_SIZE}
      style={{ position: "absolute" }}
    >
      <Circle
        cx={ARC_SIZE / 2}
        cy={ARC_SIZE / 2}
        r={ARC_RADIUS}
        fill="none"
        stroke={color}
        strokeWidth={ARC_STROKE}
        strokeLinecap="round"
        strokeDasharray={`${(ARC_LENGTH * props.percent) / 100} ${ARC_LENGTH}`}
        // Starts at the top rather than at three o'clock.
        transform={`rotate(-90 ${ARC_SIZE / 2} ${ARC_SIZE / 2})`}
      />
    </Svg>
  );
}

function AccountUsageButton(props: {
  readonly email: string | null;
  readonly limit: LowestAccountLimit | null;
}) {
  const m = useMessages();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const selectTab = useSelectWorkspaceTab();
  const arc = accountUsageArc(props.limit?.remaining ?? null);
  const label = m(WORKSPACE_TAB_LABELS.usage);
  return (
    <Pressable
      {...accountUsageAccessibility(
        props.email === null ? label : accountDisplayName(props.email),
        props.limit,
        showUsed,
        m,
      )}
      {...(props.email === null ? { accessibilityLabel: label } : {})}
      accessibilityRole="button"
      testID="workspace-account"
      // UIKit's glass adds 4 points on each side, which makes it a 44-point circle.
      className="h-[44px] w-[36px] items-center justify-center active:opacity-60"
      hitSlop={4}
      onPress={() => selectTab("usage")}
    >
      {arc ? <UsageArc {...arc} /> : null}
      {props.email === null ? (
        <SymbolView
          name="person"
          size={22}
          tintColorClassName="accent-header-foreground"
          type="monochrome"
          weight="regular"
        />
      ) : (
        // One letter in a fixed circle; VoiceOver reads the whole name.
        <Text className="text-row-title text-header-foreground" maxFontSizeMultiplier={1.4}>
          {props.email.charAt(0).toUpperCase()}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * The chat list's header button for the account and its usage; opens the Usage tab. It is there
 * from the first frame, so nothing in the header moves when the limits arrive.
 */
export function AccountUsageToolbar() {
  const email = useAccountEmail();
  const limit = useAccountUsage();
  // Always there: an item that joins the bar later makes UIKit rebuild it, which closes an open menu.
  return (
    <Toolbar placement="left">
      <Toolbar.Custom>
        <AccountUsageButton email={email} limit={limit} />
      </Toolbar.Custom>
    </Toolbar>
  );
}
