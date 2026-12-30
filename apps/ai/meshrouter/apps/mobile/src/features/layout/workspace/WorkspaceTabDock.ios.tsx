import { selectedNavigationTab, visibleNavigationTabs } from "./navigation-tab-order";
import { requireNativeView } from "expo";
import { useGT, useMessages } from "gt-react-native";
import { View, useWindowDimensions, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { nativeSidebarColumnWidth } from "../../../lib/layout";
import { useDeviceType } from "../../../native/native-layout-metrics";
import {
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import {
  useFloatingWorkspaceTabs,
  usePhoneDockMetrics,
  useSidebarWorkspaceTabs,
} from "./useSystemWorkspaceTabBar";
import { useWorkspaceCompose } from "./useWorkspaceCompose";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";

const NativeSidebarTabBar = requireNativeView<
  ViewProps & {
    tabs: readonly string[];
    selectedTab: string;
    tabLabels: Readonly<Record<string, string>>;
    selectedColor: string;
    appearance: string;
    showsCompose: boolean;
    composeLabel: string;
    compact: boolean;
    floating: boolean;
    idleColor: string;
    pillColor: string;
    fadeColor: string;
    fades: boolean;
    tabPitch: number;
    pillWidth: number;
    tabBottom: number;
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onCompose: () => void;
  }
>("T3NativeControls", "SidebarTabBar");

const TAB_BAR_HEIGHT = 128;
const PHONE_TAB_ROW_HEIGHT = 44;
/** How far above the phone's tabs a page starts to fade into its own colour. */
const PHONE_TAB_FADE = 56;

/**
 * The workspace tab bar wherever it's drawn: a row of icons on a phone, UITabBar elsewhere. A
 * sidebar column hosts it so it slides with the column. A page uses that same width, or the whole
 * window when the split is collapsed.
 */
export function WorkspaceTabDock(props: { readonly placement: "column" | "window" }) {
  const workspace = useWorkspaceTabs()!;
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const { width: windowWidth } = useWindowDimensions();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const tabs = [...visibleNavigationTabs(order, hidden), "settings" as const];
  const selectTab = useSelectWorkspaceTab();
  const gt = useGT();
  const m = useMessages();
  const tabLabels = Object.fromEntries(
    tabs.map((tab) => [tab, tab === "settings" ? gt`Settings` : m(WORKSPACE_TAB_LABELS[tab])]),
  );
  const { colors, colorScheme } = useControlTheme();
  const compose = useWorkspaceCompose();
  // Floating tabs carry compose beside them, and keep its room when it's gone so the tabs hold still.
  const floating = useFloatingWorkspaceTabs();
  const phoneDock = usePhoneDockMetrics();
  // A split view keeps compose in its sidebar, beside the tabs, and never in the detail column.
  const sidebarPicker = useSidebarWorkspaceTabs() === "picker";
  const sidebarCompose = sidebarPicker || (deviceType === "pad" && layout.usesSplitView);
  const onCompose = floating || sidebarCompose ? compose?.onPress : undefined;
  const width =
    props.placement === "column"
      ? undefined
      : layout.usesSplitView
        ? nativeSidebarColumnWidth(layout)
        : windowWidth;
  const height = phoneDock
    ? phoneDock.tabBottom + PHONE_TAB_ROW_HEIGHT + PHONE_TAB_FADE
    : TAB_BAR_HEIGHT;
  const selectedTab = selectedNavigationTab(
    order,
    workspace.state.selectedTab,
    workspace.settingsOpen,
    hidden,
  );
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = tabs.map((tab) => `${tab}=${tabLabels[tab]}`).join(":");
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        height,
        ...(width === undefined ? { right: 0 } : { width }),
      }}
    >
      <NativeSidebarTabBar
        key={tabBarKey}
        tabs={tabs}
        selectedTab={selectedTab}
        tabLabels={tabLabels}
        selectedColor={colors[phoneDock ? "--color-tab-selected" : "--color-primary"]}
        idleColor={colors["--color-tab-idle"]}
        pillColor={colors["--color-tab-pill"]}
        fadeColor={colors["--color-screen"]}
        // The chat list fades behind its start field, further up than this.
        fades={selectedTab !== "threads"}
        tabPitch={phoneDock?.tabPitch ?? 0}
        pillWidth={phoneDock?.pillWidth ?? 0}
        tabBottom={phoneDock?.tabBottom ?? 0}
        appearance={colorScheme}
        showsCompose={onCompose !== undefined}
        composeLabel={compose?.label ?? ""}
        compact={phoneDock !== null}
        floating={floating}
        onCompose={() => onCompose?.()}
        onSelectionChange={({ nativeEvent }) => {
          const tab = tabs.find((candidate) => candidate === nativeEvent.tab);
          if (tab) selectTab(tab);
        }}
        // Keep the host stable while UIKit updates the bars' intrinsic size and safe area together.
        style={{
          position: "absolute",
          bottom: 0,
          left: floating ? 8 : 0,
          maxWidth: layout.variant === "medium" && !sidebarCompose ? 280 : undefined,
          right: floating ? 12 + (onCompose ? 0 : 64) : sidebarCompose && !onCompose ? 74 : 0,
          height,
        }}
      />
    </View>
  );
}
