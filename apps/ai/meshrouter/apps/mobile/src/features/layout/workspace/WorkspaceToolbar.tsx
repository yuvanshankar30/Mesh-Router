import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { msg, useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import { homeMenuAtom } from "../../../state/home-chrome";
import { useActiveNewTask } from "../../../state/active-new-task";
import { Toolbar } from "../../../components/ui/Toolbar";
import { useIsFocused, useNavigationState } from "@react-navigation/native";
import { use, useCallback, useRef } from "react";
import { isDuoDevice } from "../../../lib/device-type";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { createNativeHeaderMenu } from "../../../components/ui/nativeHeaderMenu.ios";
import { useSettingsEnvironmentMenu } from "../../settings/components/SettingsEnvironmentFilterHeader";
import type { SearchBarCommands } from "react-native-screens";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "../AdaptiveWorkspaceLayout";
import { usePhoneChatList } from "./usePhoneChatList";
import { useWorkspaceTabControls, useWorkspaceTabs } from "./WorkspaceTabsContext";
import { shouldRestoreNativeSearch } from "./workspace-tabs-state";
import { useFloatingWorkspaceTabs, useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { WorkspaceTabToolbarButtons } from "./WorkspaceSectionToolbar";
import { useNativeSearchText } from "./useNativeSearchText";
import { useWorkspaceCompose } from "./useWorkspaceCompose";
import { AccountUsageToolbar } from "../../home/AccountUsageButton";
import { useRememberThreadSearch } from "../../home/useThreadSearchHistory";
import { useOpenPullRequestReference } from "../../pull-requests/useOpenPullRequestReference";

const SEARCH_LABELS = {
  threads: msg("Search threads"),
  pullRequests: msg("Search pull requests"),
  issues: msg("Search issues"),
  settings: msg("Search settings"),
} as const;

/** The chat list's own menu, with a dot while a chat waits for the person. */
function HomeMoreButton(props: { readonly inCapsule?: boolean }) {
  const gt = useGT();
  const menu = useAtomValue(homeMenuAtom);
  return (
    <Menu
      actions={menu?.actions ?? []}
      onPressAction={({ nativeEvent }) => menu?.onSelect(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt({ context: "button, opens a menu of more actions" })`More`}
        accessibilityValue={menu?.attention ? { text: gt`A chat needs you` } : undefined}
        testID="workspace-more"
        className={
          props.inCapsule
            ? "h-[44px] w-[44px] items-end justify-center pe-[10px] active:opacity-60"
            : "h-[44px] w-[36px] items-center justify-center active:opacity-60"
        }
      >
        <SymbolView
          name="ellipsis"
          size={18}
          tintColorClassName="accent-header-foreground"
          type="monochrome"
          weight="regular"
        />
        {menu?.attention ? (
          <View className="absolute end-[6px] top-[11px] size-[7px] rounded-full bg-status-waiting-dot" />
        ) : null}
      </Pressable>
    </Menu>
  );
}

/** One bar item, so UIKit draws search and more on one piece of glass, 4 points wider each side. */
function PhoneChatsActions() {
  const m = useMessages();
  const workspace = useWorkspaceTabControls();
  const openSearch = () => {
    if (!workspace) return;
    const offset = workspace.getScrollOffset("threads");
    workspace.dispatch({ type: "scroll", tab: "threads", offset });
    workspace.dispatch({ type: "search", tab: "threads" });
  };
  return (
    <View className="w-[92px] flex-row justify-between">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={m(SEARCH_LABELS.threads)}
        testID="workspace-search"
        className="h-[44px] w-[44px] justify-center ps-[10px] active:opacity-60"
        onPress={openSearch}
      >
        <SymbolView
          name="magnifyingglass"
          size={18}
          tintColorClassName="accent-header-foreground"
          type="monochrome"
          weight="regular"
        />
      </Pressable>
      <HomeMoreButton inCapsule />
    </View>
  );
}

export function WorkspaceToolbar(props: {
  readonly onNewTask: () => void;
  readonly sidebar?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const workspace = useWorkspaceTabs()!;
  const activeNewTask = useActiveNewTask();
  const deviceType = useDeviceType();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const floatingTabs = useFloatingWorkspaceTabs();
  const duoSearch = NATIVE_LIQUID_GLASS_SUPPORTED && isDuoDevice(deviceType);
  const bottomSearch = duoSearch && sidebarTabs !== "picker";
  const compose = useWorkspaceCompose();
  // The folded Duo has no tab dock, so compose sits in the list's bar.
  const nativeToolbarCompose =
    deviceType === "duo-folded" && compose !== null && activeNewTask === null;
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const focused = useIsFocused();
  const { layout, togglePrimarySidebar } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const registry = use(RegistryContext);
  const selectingChats = useAtomValue(homeMenuAtom, (menu) => menu?.selecting === true);
  const usesPhoneChatList = usePhoneChatList();
  const searchRef = useRef<SearchBarCommands>(null);
  const openPullRequestReference = useOpenPullRequestReference();
  const settingsMenu = useSettingsEnvironmentMenu();
  // The Settings list takes the selected tab's place, so search follows it.
  const selectedTab = workspace.settingsOpen ? "settings" : workspace.state.selectedTab;
  const tab = workspace.state.tabs[selectedTab];
  // An iPad in a narrow window has no other way to the account from its chats.
  const showsAccount = Platform.OS === "ios" && !layout.usesSplitView && selectedTab === "threads";
  const phoneChats = usesPhoneChatList && !layout.usesSplitView && selectedTab === "threads";
  // Search and more share a capsule here, so the field exists only while searching.
  const phoneChatsHeader = phoneChats && workspace.phoneDock !== undefined;
  const searchLabel = m(
    SEARCH_LABELS[
      selectedTab === "usage" || selectedTab === "workflows" || selectedTab === "dictation"
        ? "threads"
        : selectedTab
    ],
  );
  const { isTabActive: isListTabActive } = workspace;
  // A retained tab slot stays mounted while another is shown.
  const isTabActive = (tab: typeof selectedTab) =>
    tab === "settings" ? tabActive : isListTabActive(tab);
  const foldedSearch = deviceType === "duo-folded";
  const searching = tab.searchMode !== "resting";
  const primaryColumn = use(NativePrimaryColumnContext);
  // UIKit hosts integrated search outside the sidebar's sliding content.
  // Mount it after native appearance so it cannot precede the pane's reveal.
  const searchVisible =
    foldedSearch || phoneChatsHeader
      ? searching
      : deviceType !== "duo-unfolded" || primaryColumn?.presented !== false;
  const enterSearch = useCallback(() => {
    workspace.dispatch({
      type: "scroll",
      tab: selectedTab,
      offset: workspace.getScrollOffset(selectedTab),
    });
    workspace.dispatch({ type: "search", tab: selectedTab });
    if (props.sidebar && !panes.primarySidebarVisible) togglePrimarySidebar();
  }, [workspace, selectedTab, props.sidebar, panes.primarySidebarVisible, togglePrimarySidebar]);
  const rememberSearch = useRememberThreadSearch();
  const focusSearch = () => {
    if (!isTabActive(selectedTab)) return false;
    if (duoSearch || phoneChatsHeader || !NATIVE_LIQUID_GLASS_SUPPORTED) enterSearch();
    searchRef.current?.focus();
    return true;
  };
  const searchFocused = () =>
    tab.searchMode === "resting"
      ? enterSearch()
      : workspace.dispatch({ type: "search", tab: selectedTab });
  useHardwareKeyboardCommand("focusSearch", focusSearch);
  // Home draws the Settings list under the `Settings` route, which holds navigation focus.
  const settingsListOnTop = useNavigationState(
    (state) => state.routes[state.index]?.name === "Settings",
  );
  // The sidebar remains visible while its detail owns navigation focus.
  const searchHostVisible = focused || settingsListOnTop || primaryColumn?.presented === true;
  const { nativeTextRef, restoreSearch } = useNativeSearchText({
    searchRef,
    tab,
    readTab: () => registry.get(workspace.stateAtom).tabs[selectedTab],
    appearance: [selectedTab, focused, searchHostVisible, searchVisible, bottomSearch].join(),
    tabActive,
    shouldRestore: (current) =>
      searchHostVisible &&
      searchVisible &&
      isTabActive(selectedTab) &&
      shouldRestoreNativeSearch(current, duoSearch),
    integrated: NATIVE_LIQUID_GLASS_SUPPORTED,
  });
  const cancelSearch = () => {
    if (selectedTab === "threads") rememberSearch(tab.query);
    nativeTextRef.current = "";
    workspace.cancelSearch(selectedTab);
  };
  const bottomCompose =
    deviceType === "duo-unfolded" && bottomSearch && searchVisible && compose !== null;
  const composeButton = (
    <Toolbar.Button
      identifier="workspace-compose"
      accessibilityLabel={compose?.label}
      icon="square.and.pencil"
      onPress={compose?.onPress}
      separateBackground
    />
  );
  const headerComposeButton =
    compose !== null &&
    !isDuoDevice(deviceType) &&
    !phoneChatsHeader &&
    !(deviceType === "pad" && layout.usesSplitView) &&
    sidebarTabs !== "picker" &&
    !floatingTabs ? (
      <Toolbar.Button
        accessibilityLabel={compose.label}
        icon="square.and.pencil"
        onPress={compose.onPress}
      />
    ) : null;
  const searchButton = foldedSearch ? (
    <Toolbar.Button
      identifier="workspace-search"
      accessibilityLabel={searchVisible ? gt`Close search` : searchLabel}
      icon={searchVisible ? "xmark" : "magnifyingglass"}
      onPress={searchVisible ? () => searchRef.current?.cancelSearch() : focusSearch}
      separateBackground
    />
  ) : null;
  const doneButton = (
    <Toolbar.Button
      identifier="workspace-select-done"
      label={gt`Done`}
      onPress={() => registry.get(homeMenuAtom)?.onDone()}
    />
  );
  return (
    <>
      <NativeStackScreenOptions
        optionsVersion={[selectedTab, tab.searchMode]}
        listeners={{ transitionEnd: restoreSearch }}
        options={{
          // Without Liquid Glass, Settings keeps its search field out instead of a search button,
          // which would take the header's trailing items from the scope filter.
          headerSearchBarOptions:
            (NATIVE_LIQUID_GLASS_SUPPORTED ||
              tab.searchMode !== "resting" ||
              workspace.settingsOpen) &&
            searchVisible
              ? {
                  ref: searchRef,
                  autoFocus: tab.searchMode === "active",
                  autoCapitalize: "none",
                  hideNavigationBar: false,
                  hideWhenScrolling: false,
                  obscureBackground: false,
                  placement: NATIVE_LIQUID_GLASS_SUPPORTED
                    ? bottomSearch
                      ? "integrated"
                      : "integratedButton"
                    : "stacked",
                  allowToolbarIntegration:
                    NATIVE_LIQUID_GLASS_SUPPORTED &&
                    deviceType !== "phone" &&
                    sidebarTabs !== "picker",
                  placeholder: searchLabel,
                  cancelButtonHidden: foldedSearch,
                  onFocus: searchFocused,
                  onBlur: () => {
                    // An empty field left open would keep the chats' own buttons away.
                    if (phoneChatsHeader && nativeTextRef.current.trim() === "") cancelSearch();
                    else workspace.dispatch({ type: "expand", tab: selectedTab });
                  },
                  onSearchButtonPress: () => {
                    if (selectedTab === "threads") rememberSearch(tab.query);
                    if (selectedTab === "pullRequests" && openPullRequestReference(tab.query)) {
                      workspace.dispatch({ type: "query", query: "", tab: selectedTab });
                      searchRef.current?.setText("");
                    }
                    searchRef.current?.blur();
                  },
                  onChangeText: ({ nativeEvent }) => {
                    nativeTextRef.current = nativeEvent.text;
                    workspace.dispatch({
                      type: "query",
                      query: nativeEvent.text,
                      tab: selectedTab,
                    });
                  },
                  onCancelButtonPress: cancelSearch,
                }
              : undefined,
        }}
      />
      {showsAccount && !(phoneChatsHeader && searching) ? <AccountUsageToolbar /> : null}
      {/* UIKit lays trailing items out from the edge inward. */}
      {workspace.settingsOpen ? (
        <Toolbar placement="right">
          {searchButton}
          {nativeToolbarCompose && foldedSearch ? <Toolbar.Spacer width={8} /> : null}
          {headerComposeButton}
          {createNativeHeaderMenu(settingsMenu)}
          {nativeToolbarCompose ? composeButton : null}
        </Toolbar>
      ) : phoneChats && selectingChats ? (
        <Toolbar placement="right">{doneButton}</Toolbar>
      ) : phoneChatsHeader ? (
        <Toolbar placement="right">
          {searching ? null : (
            <Toolbar.Custom>
              <PhoneChatsActions />
            </Toolbar.Custom>
          )}
        </Toolbar>
      ) : (
        <Toolbar placement="right">
          {searchButton}
          {nativeToolbarCompose && foldedSearch ? <Toolbar.Spacer width={8} /> : null}
          {nativeToolbarCompose ? composeButton : null}
          {phoneChats ? (
            <Toolbar.Custom>
              <HomeMoreButton />
            </Toolbar.Custom>
          ) : null}
          {headerComposeButton}
          {NATIVE_LIQUID_GLASS_SUPPORTED ? null : (
            <Toolbar.Button
              accessibilityLabel={searchLabel}
              icon="magnifyingglass"
              onPress={focusSearch}
            />
          )}
        </Toolbar>
      )}
      <Toolbar placement="bottom">
        {sidebarTabs === "toolbar" ? <WorkspaceTabToolbarButtons /> : null}
        {bottomSearch && searchVisible ? <Toolbar.SearchBarSlot /> : null}
        {bottomCompose ? <Toolbar.Spacer width={0} /> : null}
        {bottomCompose ? composeButton : null}
      </Toolbar>
    </>
  );
}
