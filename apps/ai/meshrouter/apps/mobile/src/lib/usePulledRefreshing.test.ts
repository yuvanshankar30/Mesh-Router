import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { usePulledRefreshing } from "./usePulledRefreshing";

it("spins only for a pull, and stops when its read ends", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let hook!: ReturnType<typeof usePulledRefreshing>;
  const refresh = vi.fn();
  function Probe(props: { pending: boolean }) {
    hook = usePulledRefreshing(props.pending, refresh);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (pending: boolean) => act(() => root.render(createElement(Probe, { pending })));

  render(true);
  expect(hook.refreshing).toBe(false);
  render(false);
  act(() => {
    hook.onRefresh();
    root.render(createElement(Probe, { pending: true }));
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(hook.refreshing).toBe(true);
  render(false);
  render(true);
  expect(hook.refreshing).toBe(false);
  act(() => root.unmount());
});
