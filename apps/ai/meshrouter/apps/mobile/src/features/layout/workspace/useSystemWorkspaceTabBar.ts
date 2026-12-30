import { isDuoDevice } from "../../../lib/device-type";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useDeviceType, useNativeLayoutMetrics } from "../../../native/native-layout-metrics";
import { visibleNavigationTabs } from "./navigation-tab-order";
import { useHiddenNavigationTabs, useNavigationTabOrder } from "./navigation-tabs";
import { phoneDockMetrics } from "./phone-dock-metrics";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import { workspaceUsesColumns } from "./workspace-tabs-state";

function useWorkspacePage() {
  const settingsOpen = useWorkspaceTabControls()?.settingsOpen ?? false;
  return (
    useWorkspaceTabsSelector((state) => !workspaceUsesColumns(state.selectedTab, settingsOpen)) ===
    true
  );
}

export function useSidebarWorkspaceTabs(): "picker" | "toolbar" | null {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const metrics = useNativeLayoutMetrics();
  const page = useWorkspacePage();
  if (Platform.OS !== "ios" || !layout.usesSplitView || page) return null;
  if (deviceType === "pad") return null;
  // Portrait Duo has no system rail; keep its tabs in the sidebar like iPad.
  if (deviceType === "duo-unfolded" && (metrics?.verticalBarEdge ?? "none") === "none")
    return "picker";
  return (metrics?.verticalBarEdge ?? "none") === "none" ? "toolbar" : null;
}

export function useCompactWorkspaceTabs() {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  return (
    Platform.OS === "ios" &&
    deviceType !== "pad" &&
    !layout.usesSplitView &&
    !isDuoDevice(deviceType)
  );
}

/**
 * Where the iPhone's own tab row and start field sit, or null in every other layout. Reads the
 * safe area, so call it outside the provider that reports 0 to the screens above the row.
 */
export function usePhoneDockMetrics() {
  const compactTabs = useCompactWorkspaceTabs();
  const { width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  // Settings closes the row.
  const tabCount = visibleNavigationTabs(order, hidden).length + 1;
  return compactTabs ? phoneDockMetrics({ width, bottomInset: bottom, tabCount }) : null;
}

/** The iPad's tab bar in a narrow window floats with compose beside it. Before iOS 26 UITabBar is
 * opaque and full width, so it sits flush and compose stays in the header. */
export function useFloatingWorkspaceTabs() {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  return NATIVE_LIQUID_GLASS_SUPPORTED && deviceType === "pad" && !layout.usesSplitView;
}

export function useSystemWorkspaceTabBar() {
  const deviceType = useDeviceType();
  const { layout } = useAdaptiveWorkspaceLayout();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const compactTabs = useCompactWorkspaceTabs();
  return (
    Platform.OS === "ios" &&
    deviceType !== "pad" &&
    layout.variant !== "medium" &&
    sidebarTabs === null &&
    !compactTabs
  );
}
