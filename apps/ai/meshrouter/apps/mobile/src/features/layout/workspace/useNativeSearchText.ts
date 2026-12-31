import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { SearchBarCommands } from "react-native-screens";

import type { WorkspaceTabState } from "./workspace-tabs-state";

/**
 * Keeps the native search field and a tab's query together. The field owns its text while a person
 * types: a rendered query trails the keyboard, so writing it back would drop and reorder letters.
 * Text goes to the field only when something else changed the query, or when the field comes back
 * on screen or rests.
 */
export function useNativeSearchText(input: {
  readonly searchRef: RefObject<SearchBarCommands | null>;
  readonly tab: WorkspaceTabState;
  /** The tab's state now, not as last rendered. */
  readonly readTab: () => WorkspaceTabState;
  /** Changes when the field may have been mounted again or uncovered. */
  readonly appearance: string;
  readonly tabActive: boolean;
  /** Whether a search in this state belongs in the field, which must be on screen. */
  readonly shouldRestore: (tab: WorkspaceTabState) => boolean;
  /** Liquid Glass draws search inside the bar, where it can collapse to a button. */
  readonly integrated: boolean;
}) {
  const { tab, appearance, tabActive } = input;
  /** What the field last reported or was given. */
  const nativeTextRef = useRef(tab.query);
  const restoredAppearanceRef = useRef<string | null>(null);
  const write = (text: string) => {
    nativeTextRef.current = text;
    input.searchRef.current?.setText(text);
  };
  const restore = (rewrite: boolean) => {
    const current = input.readTab();
    if (current.searchMode === "resting") {
      // A search cancelled while its screen was covered leaves its text in the native field.
      if (rewrite) write("");
      return;
    }
    if (!input.shouldRestore(current)) return;
    if (current.query !== nativeTextRef.current || (rewrite && current.query !== ""))
      write(current.query);
    // Integrated search collapses to its button when its screen reappears,
    // which would hide the query that still filters the list.
    if (input.integrated) {
      input.searchRef.current?.setActive(true);
      if (current.searchMode === "active") input.searchRef.current?.focus();
    }
  };
  const writeOutsideChange = useEffectEvent(() => {
    const current = input.readTab();
    if (current.searchMode !== "resting" && current.query !== nativeTextRef.current)
      write(current.query);
  });
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- pushes a query chosen outside the field, such as a recent search, into the native UISearchBar
  useEffect(() => {
    writeOutsideChange();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The query is read live, as the rendered one trails the keyboard.
  }, [tab.query]);
  const restoreAfterChange = useEffectEvent(() => {
    const reappeared = restoredAppearanceRef.current !== appearance;
    restoredAppearanceRef.current = appearance;
    restore(reappeared || tab.searchMode !== "active");
  });
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- schedules a frame to restore the native search bar's text and focus when it comes back or its mode changes
  useEffect(() => {
    if (!tabActive) {
      restoredAppearanceRef.current = null;
      return;
    }
    const frame = requestAnimationFrame(() => restoreAfterChange());
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Both values mark when the native field needs its state again.
  }, [appearance, tab.searchMode, tabActive]);
  return { nativeTextRef, restoreSearch: () => restore(true) };
}
