import { useGT, useMessages } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { Platform, Pressable } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom } from "../../../state/preferences";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { isSharedSlotTab, type SharedSlotTab } from "./navigation-tab-order";
import { WorkspaceConnectionLine } from "../../home/WorkspaceConnectionTitle";
import { openSettings } from "../../settings/settings-navigation";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { WORKSPACE_PAGE_TITLES, WorkspacePageTitle } from "./WorkspacePageTitle";

const TITLES = {
  pullRequests: WORKSPACE_PAGE_TITLES.pullRequests,
  issues: WORKSPACE_PAGE_TITLES.issues,
} as const;

/** The title of the tab pull requests and issues share: names the list and switches it. */
export function SharedSlotTitle(props: {
  readonly tab: SharedSlotTab;
  /** At the top of the phone's page instead of in a header. */
  readonly large?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const selectTab = useSelectWorkspaceTab();
  const { scale } = useAndroidControlSizing();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hidden = AsyncResult.isSuccess(preferences)
    ? (preferences.value.hiddenNavigationTabs ?? [])
    : [];
  const switchable = !hidden.includes(props.tab === "issues" ? "pullRequests" : "issues");
  const title = props.large ? (
    <Text
      accessibilityRole={switchable ? undefined : "header"}
      textRole="pageTitle"
      className="shrink font-mesh-semibold text-foreground"
    >
      {messages(TITLES[props.tab])}
    </Text>
  ) : (
    <Text
      allowFontScaling={Platform.OS === "ios"}
      maxFontSizeMultiplier={1.4}
      numberOfLines={1}
      className="font-mesh-semibold text-foreground"
      style={{ fontSize: Platform.OS === "ios" ? 17 : 20 * scale }}
    >
      {messages(TITLES[props.tab])}
    </Text>
  );
  if (!switchable) return title;
  return (
    <Menu
      actions={Object.entries(TITLES)
        .filter(([id]) => !hidden.includes(id))
        .map(([id, title]) => ({
          id,
          title: messages(title),
          state: id === props.tab ? ("on" as const) : ("off" as const),
        }))}
      onPressAction={({ nativeEvent }) => {
        const id = nativeEvent.event;
        if (isSharedSlotTab(id) && id !== props.tab) selectTab(id);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${{ list: messages(TITLES[props.tab]) }}, switch list`}
        hitSlop={8}
        className={
          props.large
            ? "flex-row items-center gap-1.5 self-start active:opacity-60"
            : "flex-row items-center gap-1.5"
        }
      >
        {title}
        <SymbolView
          name="chevron.down"
          size={Math.round(12 * scale)}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
          weight="regular"
        />
      </Pressable>
    </Menu>
  );
}

/** What the phone's pull request and issue lists start with, as Chats does. */
export function SharedSlotPageTitle(props: { readonly tab: SharedSlotTab }) {
  const navigation = useNavigation();
  return (
    <WorkspacePageTitle title={<SharedSlotTitle tab={props.tab} large />}>
      <WorkspaceConnectionLine
        loading={false}
        onPress={() => openSettings(navigation, "SettingsEnvironments")}
      />
    </WorkspacePageTitle>
  );
}
