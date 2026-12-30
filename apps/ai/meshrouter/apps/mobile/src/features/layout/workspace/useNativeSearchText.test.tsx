import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { SearchBarCommands } from "react-native-screens";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { useNativeSearchText } from "./useNativeSearchText";
import type { WorkspaceTabState } from "./workspace-tabs-state";

const field = {
  setText: vi.fn<(text: string) => void>(),
  setActive: vi.fn(),
  focus: vi.fn(),
};
const searchRef = { current: field as unknown as SearchBarCommands };
const searching: WorkspaceTabState = {
  query: "",
  searchMode: "active",
  scrollOffset: 0,
  searchEntryOffset: 0,
};

let root: Root;
let live: WorkspaceTabState;
const search: { current: ReturnType<typeof useNativeSearchText> | null } = { current: null };

function Harness(props: { readonly tab: WorkspaceTabState; readonly appearance: string }) {
  const result = useNativeSearchText({
    searchRef,
    tab: props.tab,
    readTab: () => live,
    appearance: props.appearance,
    tabActive: true,
    shouldRestore: () => true,
    integrated: true,
  });
  useEffect(() => {
    search.current = result;
  });
  return null;
}

function show(tab: WorkspaceTabState, appearance = "shown") {
  act(() => root.render(<Harness tab={tab} appearance={appearance} />));
  act(() => vi.runAllTimers());
}

/** What the toolbar does when the field reports a letter. */
function type(text: string) {
  search.current!.nativeTextRef.current = text;
  live = { ...live, query: text };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 16));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  root = createRoot(document.createElement("div"));
  live = searching;
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("never writes to the field while a person types, also when renders trail", () => {
  show(live);
  type("A");
  const trailing = live;
  type("Add");
  show(trailing);
  show(live);
  expect(field.setText).not.toHaveBeenCalled();
  expect(field.focus).toHaveBeenCalledTimes(1);
});

it("writes a query chosen outside the field", () => {
  show(live);
  live = { ...live, query: "recent" };
  show(live);
  expect(field.setText.mock.calls).toEqual([["recent"]]);
});

it("restores the query when the field comes back and clears it at rest", () => {
  show(live);
  type("retry");
  show(live);
  show(live, "covered");
  expect(field.setText.mock.calls).toEqual([["retry"]]);
  live = { ...live, query: "", searchMode: "resting" };
  show(live, "covered");
  expect(field.setText).toHaveBeenLastCalledWith("");
});
