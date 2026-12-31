/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real loading screen and spinner; only the native views they draw with are stood in */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const fades = vi.hoisted(() => [] as Array<{ duration: number; toValue: number }>);

vi.mock("react-native", () => ({
  StatusBar: () => null,
  View: (props: { className?: string; children?: ReactNode }) => (
    <div className={props.className}>{props.children}</div>
  ),
  ActivityIndicator: (props: { animating?: boolean; style: ReadonlyArray<object | undefined> }) => (
    <i data-opacity={(Object.assign({}, ...props.style) as { opacity: number }).opacity} />
  ),
  Animated: {
    View: (props: { accessibilityElementsHidden?: boolean; children?: ReactNode }) => (
      <section data-hidden={props.accessibilityElementsHidden}>{props.children}</section>
    ),
    Value: vi.fn(),
    timing: (_value: unknown, fade: { duration: number; toValue: number }) => ({
      start: () => fades.push(fade),
      stop: () => {},
    }),
  },
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("./ui/AppText", () => ({
  AppText: (props: { children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("./BrandMark", () => ({ BrandMark: () => <b /> }));

import { LoadingScreen } from "./LoadingScreen";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";

let root: Root;
let container: HTMLElement;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const spinner = () => container.querySelector("i")?.dataset.opacity;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  container = document.createElement("div");
  root = createRoot(container);
  fades.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("lays the page out at once, and shows and speaks the wait only after 300 ms", () => {
  act(() => root.render(<LoadingScreen message="Opening chat" />));
  const content = container.querySelector("section");
  expect(container.firstElementChild?.className).toContain("bg-screen");
  expect(content?.textContent).toBe("Opening chat");
  expect(content?.dataset.hidden).toBe("true");
  wait(299);
  expect(fades).toEqual([]);
  expect(content?.dataset.hidden).toBe("true");
  wait(1);
  expect(content?.dataset.hidden).toBe("false");
  expect(fades).toEqual([expect.objectContaining({ duration: 150, toValue: 1 })]);
});

it("holds a spinner's place unseen for 300 ms", () => {
  act(() => root.render(<AppActivityIndicator />));
  expect(spinner()).toBe("0");
  wait(299);
  expect(spinner()).toBe("0");
  wait(1);
  expect(spinner()).toBe("1");
});

it("keeps a stopped spinner unseen, and waits again when it starts", () => {
  act(() => root.render(<AppActivityIndicator animating={false} />));
  wait(1000);
  expect(spinner()).toBe("0");
  act(() => root.render(<AppActivityIndicator animating />));
  wait(299);
  expect(spinner()).toBe("0");
  wait(1);
  expect(spinner()).toBe("1");
  act(() => root.render(<AppActivityIndicator animating={false} />));
  expect(spinner()).toBe("0");
});
