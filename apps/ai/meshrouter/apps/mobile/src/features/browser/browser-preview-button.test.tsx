/* oxlint-disable meshrouter/no-mock-soup-in-tests -- draws a native button in node: the button is the real one */
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { BrowserPreviewButton } from "./browser-preview-button";

type PressableProps = {
  readonly children?: ReactNode;
  readonly onPress?: () => void;
  readonly accessibilityRole?: string;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
};

const harness = vi.hoisted(() => ({
  pressable: null as PressableProps | null,
}));

vi.mock("react-native", () => ({
  Pressable: (props: PressableProps) => {
    harness.pressable = props;
    return <button onClick={props.onPress}>{props.children}</button>;
  },
  View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => ({
  ControlText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));

it("shows the tab label only when wide and the count badge only when compact with several tabs", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    const text = (count: number, compact?: boolean) => {
      act(() =>
        root.render(<BrowserPreviewButton count={count} onPress={() => {}} compact={compact} />),
      );
      return container.textContent;
    };
    expect(text(1)).toBe("");
    expect(text(2)).toBe("2");
    expect(text(1, false)).toBe("One tab open");
    expect(text(2, false)).toBe("2 tabs open");
  } finally {
    act(() => root.unmount());
  }
});

it("opens the browser preview once and names itself for VoiceOver", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onPress = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    const show = (count: number) => {
      harness.pressable = null;
      act(() => root.render(<BrowserPreviewButton count={count} onPress={onPress} />));
      return harness.pressable!;
    };
    const single = show(1);
    expect(single.accessibilityRole).toBe("button");
    expect(single.accessibilityLabel).toBe("View browser");
    expect(single.accessibilityHint).toBe("Watch and control browser tabs open in this chat");
    act(() => container.querySelector("button")!.click());
    expect(onPress).toHaveBeenCalledOnce();
    const many = show(3);
    expect(many.accessibilityLabel).toBe("View 3 browser tabs");
  } finally {
    act(() => root.unmount());
  }
});
