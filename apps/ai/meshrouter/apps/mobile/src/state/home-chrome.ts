import type { MenuAction } from "@react-native-menu/menu";
import * as Atom from "effect/reactivity/Atom";

import type { WorkspaceSearchTab } from "../features/layout/workspace/workspace-tabs-state";

/** What the chat list hands to the More button in the header above it. */
export interface HomeMenu {
  readonly actions: MenuAction[];
  readonly onSelect: (id: string) => void;
  /** A chat needs the person, so the More button shows a dot. */
  readonly attention: boolean;
  /** Chats are being selected, so the header shows Done instead. */
  readonly selecting: boolean;
  readonly onDone: () => void;
}

/** Null while no chat list is on screen. */
export const homeMenuAtom = Atom.make<HomeMenu | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:home-menu"),
);

/** The tab's large title has scrolled away, so the header shows it. */
export const workspaceTitleShownAtom = Atom.family((tab: WorkspaceSearchTab) =>
  Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel(`mobile:title-shown:${tab}`)),
);
