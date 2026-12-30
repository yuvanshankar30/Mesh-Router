import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import { homeMenuAtom } from "../../../state/home-chrome";
import { useActiveNewTask } from "../../../state/active-new-task";
import { Toolbar } from "../../../components/ui/Toolbar";
import { useFocusEffect, useIsFocused, useNavigationState } from "@react-navigation/native";
import { use, useCallback, useEffect, useRef } from "react";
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
function HomeMoreButton() {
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
        className="h-11 w-9 items-center justify-center active:opacity-60"
      >
        <SymbolView
          name="ellipsis"
          size={18}
          tintColorClassName="accent-header-foreground"
          type="monochrome"
          weight="regular"
        />
        {menu?.attention ? (
          <View className="absolute end-0.5 top-2.5 size-2 rounded-full bg-status-waiting-dot" />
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
    <View className="w-23 flex-row justify-between">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={m(SEARCH_LABELS.threads)}
        testID="workspace-search"
        className="h-11 w-11 justify-center ps-2.5 active:opacity-60"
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
      <HomeMoreButton />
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
  const lastNativeQueryRef = useRef(tab.query);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes externally selected recent searches into the native UISearchBar
  useEffect(() => {
    if (selectedTab !== "threads" || tab.query === lastNativeQueryRef.current) return;
    lastNativeQueryRef.current = tab.query;
    searchRef.current?.setText(tab.query);
  }, [selectedTab, tab.query]);
  const focusSearch = () => {
    if (!isTabActive(selectedTab)) return false;
    if (duoSearch || phoneChatsHeader || !NATIVE_LIQUID_GLASS_SUPPORTED) enterSearch();
    searchRef.current?.focus();
    return true;
  };
  const cancelSearch = () => {
    if (selectedTab === "threads") rememberSearch(tab.query);
    lastNativeQueryRef.current = "";
    workspace.cancelSearch(selectedTab);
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
  const restoreSearch = () => {
    // A search cancelled while its screen was covered leaves its text in the native field.
    if (tab.searchMode === "resting") {
      lastNativeQueryRef.current = "";
      searchRef.current?.setText("");
    }
    if (
      searchHostVisible &&
      searchVisible &&
      isTabActive(selectedTab) &&
      shouldRestoreNativeSearch(tab, duoSearch)
    ) {
      lastNativeQueryRef.current = tab.query;
      searchRef.current?.setText(tab.query);
      // Integrated search collapses to its button when its screen reappears,
      // which would hide the query that still filters the list.
      if (NATIVE_LIQUID_GLASS_SUPPORTED) {
        searchRef.current?.setActive(true);
        if (tab.searchMode === "active") searchRef.current?.focus();
      }
    }
  };
  useFocusEffect(
    useCallback(() => {
      const frame = requestAnimationFrame(restoreSearch);
      return () => cancelAnimationFrame(frame);
    }, [restoreSearch]),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules a frame to restore the native search bar's text and focus when its tab becomes active
  useEffect(() => {
    if (!tabActive) return;
    const frame = requestAnimationFrame(restoreSearch);
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Moving the search bar to the bottom toolbar restores its focus and query.
  }, [restoreSearch, tabActive, bottomSearch]);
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
                    if (phoneChatsHeader && lastNativeQueryRef.current.trim() === "")
                      cancelSearch();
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
                    lastNativeQueryRef.current = nativeEvent.text;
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
      {phoneChats && !(phoneChatsHeader && searching) ? <AccountUsageToolbar /> : null}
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
