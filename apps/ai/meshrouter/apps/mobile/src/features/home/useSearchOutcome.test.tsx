import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { useSearchOutcome } from "./useSearchOutcome";

type Search = Parameters<typeof useSearchOutcome>[0];
let root: Root;
let said: ReturnType<typeof useSearchOutcome>;

function Probe(props: Search) {
  const outcome = useSearchOutcome(props);
  useLayoutEffect(() => {
    said = outcome;
  });
  return null;
}
const search = (query: string, isPending: boolean, failed = false, empty = true) => {
  act(() =>
    root.render(<Probe query={query} isPending={isPending} failed={failed} empty={empty} />),
  );
  return said;
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("says nothing for 300 ms, then that it is searching, then what came of it", () => {
  expect(search("abc", true)).toBeNull();
  wait(299);
  expect(said).toBeNull();
  wait(1);
  expect(said).toBe("searching");
  wait(1000);
  expect(search("abc", false)).toEqual({ kind: "none", query: "abc" });
});

it("goes straight to the outcome of a quick search", () => {
  search("abc", true);
  wait(100);
  expect(search("abc", false, true)).toEqual({ kind: "failed", query: "abc" });
});

it("does not change with every key", () => {
  search("abc", false);
  for (const query of ["abcd", "abcde"]) {
    expect(search(query, true)).toMatchObject({ kind: "none" });
    wait(100);
    expect(search(query, false)).toEqual({ kind: "none", query });
  }
});

it("starts over once the search is empty", () => {
  search("abc", false);
  expect(search("", false)).toBeNull();
  expect(search("x", true)).toBeNull();
});

it("does not say that an earlier query with results found none", () => {
  search("d", false);
  search("de", false, false, false);
  expect(search("dex", true)).toBeNull();
  wait(300);
  expect(said).toBe("searching");
});
