import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { endCutLoad, newCutLoad, progressCutLoad, startCutLoad } from "./cutWebViewLoad";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup() {
  const load = newCutLoad();
  const onCut = vi.fn<(url: string) => void>();
  startCutLoad(load);
  return {
    onCut,
    progress: (url: string) => progressCutLoad(load, { progress: 1, url }, onCut),
    end: (loading: boolean) => endCutLoad(load, { loading }),
  };
}

it("calls onCut when a shown page ends progress without a load end", () => {
  const { onCut, progress } = setup();
  progress("https://slow.example");
  vi.advanceTimersByTime(1_000);
  expect(onCut).toHaveBeenCalledExactlyOnceWith("https://slow.example");
});

it("does not call onCut for progress that arrives after a finished load", () => {
  const { onCut, progress, end } = setup();
  end(false);
  progress("https://fast.example");
  vi.advanceTimersByTime(1_000);
  expect(onCut).not.toHaveBeenCalled();
});

it("still calls onCut when the page changed its own address while it loaded", () => {
  const { onCut, progress, end } = setup();
  end(true);
  progress("https://slow.example");
  vi.advanceTimersByTime(1_000);
  expect(onCut).toHaveBeenCalledExactlyOnceWith("https://slow.example");
});

it("cancels a pending cut when the load ends in time", () => {
  const { onCut, progress, end } = setup();
  progress("https://slow.example");
  end(false);
  vi.advanceTimersByTime(1_000);
  expect(onCut).not.toHaveBeenCalled();
});
