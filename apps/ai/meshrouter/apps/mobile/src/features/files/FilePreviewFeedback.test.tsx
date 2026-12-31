/* oxlint-disable meshrouter/no-mock-soup-in-tests -- only the 300 ms wait is under test; the native views cannot load in node */
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: ({ children, style }: { children: ReactNode; style?: { opacity?: number } }) => (
    <div data-opacity={style?.opacity}>{children}</div>
  ),
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

import { FilePreviewLoading } from "./FilePreviewFeedback";

afterEach(() => vi.useRealTimers());

it("shows the spinner only after 300 ms, with its space held from the start", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<FilePreviewLoading message="Loading file…" />));
  const held = () => container.querySelector("[data-opacity]")?.getAttribute("data-opacity");
  expect(container.textContent).toBe("Loading file…");
  expect(held()).toBe("0");
  act(() => void vi.advanceTimersByTime(299));
  expect(held()).toBe("0");
  act(() => void vi.advanceTimersByTime(2));
  expect(held()).toBe("1");
  act(() => root.unmount());
});

it("does not blink when the next loader takes over from one on screen", () => {
  vi.useFakeTimers();
  vi.advanceTimersByTime(1000);
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (key: string) =>
    act(() => root.render(<FilePreviewLoading key={key} message="Loading file…" />));
  const held = () => container.querySelector("[data-opacity]")?.getAttribute("data-opacity");
  show("address");
  expect(held()).toBe("0");
  act(() => void vi.advanceTimersByTime(300));
  show("web view");
  expect(held()).toBe("1");
  // Mounted a moment after the last one went.
  act(() => root.render(null));
  act(() => void vi.advanceTimersByTime(50));
  show("document");
  expect(held()).toBe("1");
  act(() => root.render(null));
  act(() => void vi.advanceTimersByTime(500));
  show("another file");
  expect(held()).toBe("0");
  act(() => root.unmount());
});
