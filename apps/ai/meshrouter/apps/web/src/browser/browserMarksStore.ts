import { createPageMarks, type PageMarks } from "@meshrouter/client-runtime/preview/page-marks";
import { create } from "zustand";

/**
 * The marks of every tab whose marking tools are open. The page view comes and goes with the panel,
 * the tab strip and the thread, and what someone drew has to be there when they come back.
 */
export const useBrowserMarksStore = create<{
  readonly byTabId: Readonly<Record<string, PageMarks>>;
}>()(() => ({ byTabId: {} }));

export const openBrowserMarks = (runtimeTabId: string) =>
  useBrowserMarksStore.setState(({ byTabId }) => ({
    byTabId: { ...byTabId, [runtimeTabId]: createPageMarks() },
  }));

export const closeBrowserMarks = (runtimeTabId: string) =>
  useBrowserMarksStore.setState(({ byTabId }) => {
    const { [runtimeTabId]: _closed, ...rest } = byTabId;
    return { byTabId: rest };
  });
