/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real page title, scroll view and header title; only the native views they draw with are stood in */
import { RegistryContext } from "@effect/atom-react";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type ScrollEvent = { readonly nativeEvent: { readonly contentOffset: { readonly y: number } } };
const native = vi.hoisted(() => ({
  onScroll: undefined as ((event: ScrollEvent) => void) | undefined,
  fades: [] as number[],
}));

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  const Box = (props: { accessibilityElementsHidden?: boolean; children?: ReactNode }) =>
    createElement("div", { "data-hidden": props.accessibilityElementsHidden }, props.children);
  return {
    View: Box,
    Platform: { OS: "ios" },
    Animated: {
      View: Box,
      Value: class {
        constructor(readonly start: number) {
          native.fades.push(start);
        }
      },
      timing: () => ({ start: () => {}, stop: () => {} }),
    },
  };
});
vi.mock("../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: (props: { children?: ReactNode; onScroll?: (event: ScrollEvent) => void }) => {
    native.onScroll = props.onScroll;
    return <main>{props.children}</main>;
  },
}));
vi.mock("./useBarInset", () => ({ useContentTopInset: () => 100 }));
vi.mock("./AppText", () => ({
  AppText: (props: { textRole?: string; children?: ReactNode }) => (
    <span data-role={props.textRole}>{props.children}</span>
  ),
}));

import { HomeHeaderTitle } from "../../features/home/HomeHeaderTitle";
import { appAtomRegistry } from "../../state/atom-registry";
import { workspaceTitleShownAtom } from "../../state/home-chrome";
import { ScreenScrollView, ScreenScrollViewPageTitle } from "./ScreenScrollView";

let root: Root;
let container: HTMLElement;
const shown = () => appAtomRegistry.get(workspaceTitleShownAtom("settings"));
const scrollTo = (distance: number) =>
  act(() => native.onScroll?.({ nativeEvent: { contentOffset: { y: distance - 100 } } }));
const large = () => container.querySelectorAll('[data-role="pageTitle"]').length;
const render = (title: string | null) =>
  act(() =>
    root.render(
      <ScreenScrollViewPageTitle value={{ tab: "settings", title, gap: 24 }}>
        <ScreenScrollView>
          <p>rows</p>
        </ScreenScrollView>
      </ScreenScrollViewPageTitle>,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  native.fades = [];
});
afterEach(() => act(() => root.unmount()));

it("starts a tab's page with its large title and hands it to the header after 40 points", () => {
  render("Settings");
  expect(container.textContent).toBe("Settingsrows");
  expect(shown()).toBe(false);
  scrollTo(39);
  expect(shown()).toBe(false);
  scrollTo(40);
  expect(shown()).toBe(true);
  scrollTo(0);
  expect(shown()).toBe(false);
});

it("shows no title, large or small, while search is open, and brings back the right one", () => {
  render("Settings");
  scrollTo(200);
  render(null);
  expect(large()).toBe(0);
  expect(shown()).toBe(false);
  scrollTo(300);
  expect(shown()).toBe(false);
  render("Settings");
  expect(large()).toBe(1);
  expect(shown()).toBe(true);
});

it("takes the small title away with the page", () => {
  render("Settings");
  scrollTo(200);
  act(() => root.render(null));
  expect(shown()).toBe(false);
});

it("leaves every other page, and pages inside a tab's page, without a title", () => {
  const page = (
    <ScreenScrollView>
      <p>rows</p>
    </ScreenScrollView>
  );
  act(() => root.render(page));
  expect(large()).toBe(0);
  expect(native.onScroll).toBeUndefined();
  act(() =>
    root.render(
      <ScreenScrollViewPageTitle value={{ tab: "usage", title: "Usage", gap: 0 }}>
        <ScreenScrollView>{page}</ScreenScrollView>
      </ScreenScrollViewPageTitle>,
    ),
  );
  expect(large()).toBe(1);
});

it("shows the small title at once in the header of a tab that is already scrolled", () => {
  appAtomRegistry.set(workspaceTitleShownAtom("usage"), true);
  act(() =>
    root.render(
      <RegistryContext value={appAtomRegistry}>
        <HomeHeaderTitle tab="usage" title="Usage" />
      </RegistryContext>,
    ),
  );
  expect(native.fades).toEqual([1]);
  expect(container.innerHTML).toContain('data-hidden="false"');
  appAtomRegistry.set(workspaceTitleShownAtom("usage"), false);
});
