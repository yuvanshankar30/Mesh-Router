import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { useHeldAnswer } from "./useHeldAnswer";
import { usePulledRefresh } from "./usePulledRefresh";

let root: Root;
const shown: { answer?: ReturnType<typeof useHeldAnswer<string>>; refresh?: () => void } = {};
let refreshing = false;

function Held(props: { scope: string; waiting: boolean; asked: string; value: string }) {
  const answer = useHeldAnswer(props.scope, props.waiting, props.asked, props.value);
  useLayoutEffect(() => {
    shown.answer = answer;
  });
  return null;
}
function Pulled(props: { pending: boolean }) {
  const pull = usePulledRefresh(props.pending, () => {});
  useLayoutEffect(() => {
    refreshing = pull.refreshing;
    shown.refresh = pull.onRefresh;
  });
  return null;
}
const list = (scope: string, waiting: boolean, asked: string, value: string) => {
  act(() => root.render(<Held scope={scope} waiting={waiting} asked={asked} value={value} />));
  return shown.answer;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

it("keeps the last answer until the new question has its own", () => {
  expect(list("one", true, "open", "")).toEqual({ key: "open", value: "", held: false });
  list("one", false, "open", "open rows");
  expect(list("one", true, "closed", "")).toEqual({ key: "open", value: "open rows", held: true });
  // An empty answer, or an error, is an answer too.
  expect(list("one", false, "closed", "")).toEqual({ key: "closed", value: "", held: false });
});

it("starts empty for another computer or project", () => {
  list("one", false, "open", "open rows");
  expect(list("two", true, "open", "")).toEqual({ key: "open", value: "", held: false });
});

it("shows the refresh a pull asked for, and no other", () => {
  const render = (pending: boolean) => act(() => root.render(<Pulled pending={pending} />));
  render(true);
  expect(refreshing).toBe(false);
  act(() => shown.refresh?.());
  expect(refreshing).toBe(true);
  render(false);
  expect(refreshing).toBe(false);
  render(true);
  expect(refreshing).toBe(false);
});
