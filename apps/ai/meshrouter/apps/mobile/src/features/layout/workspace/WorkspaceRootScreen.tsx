import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { isSharedSlotTab } from "./navigation-tab-order";
import { SharedSlotTitle } from "./SharedSlotTitle";
import { WORKSPACE_TAB_LABELS, useEnabledNavigationTabs } from "./navigation-tabs";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { ScreenScrollViewPageTitle } from "../../../components/ui/ScreenScrollView";
import { SECTION_GAP } from "../../settings/components/SettingsScreen";
import { WORKSPACE_PAGE_TITLES } from "./WorkspacePageTitle";
import { WorkspaceSettingsList } from "../../settings/SettingsRouteScreen";
import { WorkspaceSectionToolbar, useSectionHeaderCompose } from "./WorkspaceSectionToolbar";
import { Toolbar } from "../../../components/ui/Toolbar";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use } from "react";
import { Platform, View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { CompactBrandTitle } from "../../../components/CompactBrandTitle";
import { HeaderItemsWidthContext } from "../../../native/header-items-width";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { isDuoDevice } from "../../../lib/device-type";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import {
  useDeviceType,
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../../native/native-layout-metrics";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { HomeHeaderTitle } from "../../home/HomeHeaderTitle";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { IssuesScreen } from "../../issues/IssuesScreen";
import {
  WorkspaceTabsContext,
  WorkspaceTabsProvider,
  useWorkspaceTabControls,
  useWorkspaceTabs,
} from "./WorkspaceTabsContext";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import {
  WORKSPACE_DOCK,
  workspaceDockBottomClearance,
  workspaceUsesColumns,
} from "./workspace-tabs-state";
import { WorkspaceTabDock } from "./WorkspaceTabDock";
import {
  usePhoneDockMetrics,
  useSidebarWorkspaceTabs,
  useSystemWorkspaceTabBar,
} from "./useSystemWorkspaceTabBar";
import { usePhoneChatList } from "./usePhoneChatList";
import { openSettings } from "../../settings/settings-navigation";
import { holdLaunchSplashForHomeRows } from "../../home/home-launch-splash";

const TAB_TITLES = WORKSPACE_TAB_LABELS;
// The iOS splash shows art and fades out, so it waits until Home has drawn something to fade into.
const releaseLaunchSplash = holdLaunchSplashForHomeRows();

function WorkspaceRootTitle(props: {
  readonly columnWidth: number;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state, settingsOpen } = useWorkspaceTabs()!;
  const maxWidth = Math.max(0, props.columnWidth - (use(HeaderItemsWidthContext) ?? 160));
  const enabled = useEnabledNavigationTabs();
  const tabTitle = settingsOpen
    ? gt`Settings`
    : enabled.length
      ? m(TAB_TITLES[state.selectedTab])
      : gt({ context: "screen title when every navigation tab is hidden" })`Navigation`;
  return (
    <View style={{ width: maxWidth, minHeight: 32, justifyContent: "center" }}>
      <WorkspaceConnectionTitle
        brand={
          !settingsOpen && isSharedSlotTab(state.selectedTab) ? (
            <SharedSlotTitle tab={state.selectedTab} />
          ) : (
            <CompactBrandTitle
              accessibilityLabel={gt`${{ product: "MeshRouter" }}, ${{ title: tabTitle }}`}
              fit
            />
          )
        }
        maxWidth={maxWidth}
        onPress={props.onOpenEnvironments}
      />
    </View>
  );
}

function WorkspaceRootContent() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { width: windowWidth } = useWindowDimensions();
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const primaryColumn = use(NativePrimaryColumnContext);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = useNativeLayoutMetrics();
  const deviceType = useDeviceType();
  const systemTabBar = useSystemWorkspaceTabBar();
  const phoneDock = usePhoneDockMetrics();
  const phoneChatList = usePhoneChatList() && !layout.usesSplitView;
  const enabled = useEnabledNavigationTabs();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const sidebarPicker = sidebarTabs === "picker" || (deviceType === "pad" && layout.usesSplitView);
  const sidebarNavigation =
    primaryColumn !== null &&
    (layout.usesSplitView ||
      deviceType === "pad" ||
      (nativeMetrics !== null && nativeMetrics.verticalBarEdge !== "none"));
  const width = columnMetrics?.width ?? windowWidth;
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const workspace = useWorkspaceTabs()!;
  const controls = useWorkspaceTabControls()!;
  const { state } = workspace;
  // Settings is a workspace tab too; its list takes the place of the selected tab's.
  const settingsOpen = workspace.settingsOpen;
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const renderHeaderTitle = () => (
    <WorkspaceRootTitle
      columnWidth={width}
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
    />
  );
  const tab = state.tabs[settingsOpen ? "settings" : state.selectedTab];
  const bottomClearance =
    layout.variant === "medium" && !workspaceUsesColumns(state.selectedTab)
      ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
      : isDuoDevice(deviceType)
        ? // The column's safe area holds the Duo's search toolbar, but not the sidebar's own tab bar.
          Math.max(insets.bottom + (sidebarPicker ? 64 : 0), keyboardHeight) + 16
        : phoneDock || deviceType === "pad"
          ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
          : Math.max(insets.bottom, keyboardHeight) +
            (systemTabBar || sidebarTabs || tab.searchMode !== "resting"
              ? sidebarPicker
                ? 80
                : 16
              : WORKSPACE_DOCK.height + WORKSPACE_DOCK.bottomGap + 16);
  const sectionCompose = useSectionHeaderCompose();
  const pageComposeButton =
    sectionCompose !== null ? (
      <Toolbar.Button
        identifier="workspace-compose"
        accessibilityLabel={sectionCompose.label}
        icon="square.and.pencil"
        onPress={sectionCompose.onPress}
        separateBackground
      />
    ) : undefined;
  const context = { ...controls, bottomClearance, ...(phoneDock ? { phoneDock } : {}) };
  const chatsShown = enabled.length > 0 && !settingsOpen && state.selectedTab === "threads";
  const phoneChats = phoneChatList && chatsShown;
  const shownTab = settingsOpen ? "settings" : state.selectedTab;
  // The phone's pages start with a large title; the header names them once it has scrolled away.
  const pageTab =
    (enabled.length > 0 || settingsOpen) && shownTab !== "workflows" && (phoneDock || phoneChats)
      ? shownTab
      : null;
  const renderPageHeaderTitle =
    pageTab === null
      ? undefined
      : () => (
          <HomeHeaderTitle key={pageTab} tab={pageTab} title={m(WORKSPACE_PAGE_TITLES[pageTab])} />
        );
  const settingsTitle = {
    tab: "settings",
    title: tab.searchMode === "resting" ? m(WORKSPACE_PAGE_TITLES.settings) : null,
    gap: SECTION_GAP,
  } as const;
  // The toolbar writes the account button there.
  const listHasAccount = Platform.OS === "ios" && !layout.usesSplitView && chatsShown;

  return (
    <WorkspaceTabsContext value={context}>
      <View
        className={sidebarPicker ? "flex-1 bg-drawer" : "flex-1 bg-screen"}
        onLayout={releaseLaunchSplash}
      >
        <NativeStackScreenOptions
          optionsVersion={[
            settingsOpen,
            state.selectedTab,
            width,
            sidebarNavigation,
            enabled.length,
            pageTab,
            listHasAccount,
          ]}
          options={{
            title: settingsOpen
              ? gt`Settings`
              : enabled.length
                ? m(TAB_TITLES[state.selectedTab])
                : gt({ context: "screen title when every navigation tab is hidden" })`Navigation`,
            headerShown: true,
            headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
            headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED
              ? { backgroundColor: "transparent" }
              : undefined,
            contentStyle: undefined,
            ...(enabled.length === 0
              ? {
                  headerSearchBarOptions: undefined,
                  // The phone's toolbar keeps New chat there without any tab.
                  ...(phoneDock ? {} : { unstable_headerRightItems: () => [] }),
                }
              : {}),
            ...(listHasAccount ? {} : { unstable_headerLeftItems: () => [] }),
            // Beside a detail column the tab bar names the tab and the detail header the page,
            // so the sidebar keeps the brand.
            headerTitle:
              renderPageHeaderTitle ??
              (sidebarNavigation || (!settingsOpen && workspaceUsesColumns(state.selectedTab))
                ? renderHeaderTitle
                : undefined),
          }}
        />
        <SafeAreaInsetsContext value={phoneDock ? { ...insets, bottom: 0 } : insets}>
          {/* Usage and Dictation draw their own header. */}
          {headerOnly &&
          (settingsOpen ||
            (state.selectedTab !== "usage" &&
              state.selectedTab !== "dictation")) ? null : settingsOpen ? (
            <ScreenScrollViewPageTitle value={phoneDock ? settingsTitle : null}>
              <WorkspaceSettingsList />
            </ScreenScrollViewPageTitle>
          ) : enabled.length === 0 ? (
            <WorkspaceNoTabs />
          ) : state.selectedTab === "threads" ? (
            <HomeRouteScreen />
          ) : state.selectedTab === "pullRequests" ? (
            <PullRequestsScreen />
          ) : state.selectedTab === "issues" ? (
            <IssuesScreen />
          ) : (
            <WorkspaceExtraTab tab={state.selectedTab} headerTrailing={pageComposeButton} />
          )}
        </SafeAreaInsetsContext>
        {deviceType !== "pad" && deviceType !== "phone" && sidebarPicker ? (
          <WorkspaceTabDock placement="column" />
        ) : null}
        {enabled.length === 0 && !settingsOpen ? (
          phoneDock ? (
            <WorkspaceSectionToolbar />
          ) : null
        ) : settingsOpen || workspaceUsesColumns(state.selectedTab) ? (
          <WorkspaceToolbar sidebar={sidebarNavigation} onNewTask={startNewTask} />
        ) : (
          <WorkspaceSectionToolbar
            showCompose={state.selectedTab !== "usage" && state.selectedTab !== "dictation"}
          />
        )}
      </View>
    </WorkspaceTabsContext>
  );
}

export function WorkspaceRootScreen() {
  const workspace = useWorkspaceTabControls();
  return workspace ? (
    <WorkspaceRootContent />
  ) : (
    <WorkspaceTabsProvider>
      <WorkspaceRootContent />
    </WorkspaceTabsProvider>
  );
}
