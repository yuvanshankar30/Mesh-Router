import { msg, type Msg } from "gt-react-native";
import { useEffectEvent, useLayoutEffect, type ReactNode } from "react";
import { View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { appAtomRegistry } from "../../../state/atom-registry";
import { workspaceTitleShownAtom } from "../../../state/home-chrome";
import type { SharedSlotTab } from "./navigation-tab-order";
import type { WorkspaceSearchTab } from "./workspace-tabs-state";

export type TitledWorkspaceTab = Exclude<WorkspaceSearchTab, "workflows">;

/** What the phone calls each tab's page, large in the page and small in the header. */
export const WORKSPACE_PAGE_TITLES = {
  threads: msg({ context: "screen title, the list of chats" })`Chats`,
  pullRequests: msg("Pull requests"),
  issues: msg({ context: "screen title, list of issues" })`Issues`,
  dictation: msg("Dictation"),
  usage: msg({ context: "screen title" })`Usage`,
  settings: msg("Settings"),
} as const satisfies Readonly<Record<TitledWorkspaceTab, string | Msg>> &
  Readonly<Record<SharedSlotTab, string | Msg>>;

/** How far a large title scrolls before the header shows it. */
const TITLE_SCROLL_DISTANCE = 40;

/** The large title a phone tab's page starts with. It scrolls away with the page. */
export function WorkspacePageTitle(props: {
  /** A plain name, or a control that names the page. */
  readonly title: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <View className="gap-[4px] px-[24px] pb-[12px] pt-[14px]">
      {typeof props.title === "string" ? (
        <AppText
          accessibilityRole="header"
          textRole="pageTitle"
          className="font-mesh-semibold text-foreground"
        >
          {props.title}
        </AppText>
      ) : (
        props.title
      )}
      {props.children}
    </View>
  );
}

/**
 * Tells the header of `tab` once its large title has scrolled away. Call the result with every new
 * distance from the page's top. `titled` is false while the page has no large title, as in search.
 */
export function useWorkspaceTitleScroll(
  tab: TitledWorkspaceTab | null,
  titled: boolean,
  getOffset: () => number,
) {
  const active = titled ? tab : null;
  const startOffset = useEffectEvent(getOffset);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- tells the header where the page starts out before it draws, and that there is no title to show once the page is gone
  useLayoutEffect(() => {
    if (active === null) return;
    const shown = workspaceTitleShownAtom(active);
    appAtomRegistry.set(shown, startOffset() >= TITLE_SCROLL_DISTANCE);
    return () => appAtomRegistry.set(shown, false);
  }, [active]);
  return (offset: number) => {
    if (active === null) return;
    appAtomRegistry.set(workspaceTitleShownAtom(active), offset >= TITLE_SCROLL_DISTANCE);
  };
}
