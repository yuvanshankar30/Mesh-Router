import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { act, createContext, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { StackHeaderConfigProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";

const bridge = vi.hoisted(() => ({
  ios: undefined as StackHeaderConfigProps["ios"],
  deviceType: "phone",
}));

vi.mock("react-native", () => ({
  StyleSheet: { flatten: (style: unknown) => style },
  View: ({ style }: { style: object }) => <div data-style={JSON.stringify(style)} />,
}));
vi.mock("@react-navigation/elements", () => ({
  HeaderHeightContext: createContext<number | undefined>(undefined),
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: vi.fn() },
  useKeyboardState: () => false,
}));
vi.mock("../lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => ({ colors: { background: "#191919", card: "white" } }),
}));
vi.mock("./native-layout-metrics", () => ({
  useDeviceType: () => bridge.deviceType,
  useNativeLayoutMetrics: () => null,
}));
vi.mock("react-native-screens", () => ({
  Stack: {
    HeaderConfig: ({ ios }: StackHeaderConfigProps) => {
      bridge.ios = ios;
      return null;
    },
  },
}));

import { HeaderHeightContext } from "@react-navigation/elements";
import { PageHeaderFade, V5StackHeader } from "./V5StackHeader.ios";

it.each(["leadingItems", "trailingItems", "toolbarItems"] as const)(
  "updates native enabled state after permissions change in %s",
  (placement) => {
    bridge.ios = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const onPress = () => {};
    try {
      for (const disabled of [true, false, undefined, true]) {
        const items: NativeStackHeaderItem[] = [
          { type: "button", label: "Files", disabled, onPress },
          {
            type: "menu",
            label: "Terminal",
            disabled,
            menu: { items: [{ type: "action", label: "Open terminal", onPress }] },
          },
        ];
        act(() =>
          root.render(
            <V5StackHeader
              canGoBack={false}
              options={{
                unstable_headerLeftItems: () => (placement === "leadingItems" ? items : []),
                unstable_headerRightItems: () => (placement === "trailingItems" ? items : []),
                unstable_headerToolbarItems: () => (placement === "toolbarItems" ? items : []),
              }}
            />,
          ),
        );
        const nativeItems = (bridge.ios as StackHeaderConfigProps["ios"])?.[placement];
        expect(nativeItems).toHaveLength(2);
        for (const item of nativeItems ?? []) {
          if (item.type !== "item" || "render" in item)
            throw new Error("Expected a native bar item");
          // RNSHeaderContentFactory sets UIBarButtonItem.enabled to !item.disabled.
          expect(!item.disabled).toBe(!disabled);
        }
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("gives a page's glass bar the page's colour on a phone only", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const background = (
    deviceType: string,
    options: ComponentProps<typeof V5StackHeader>["options"],
  ) => {
    bridge.deviceType = deviceType;
    act(() => root.render(<V5StackHeader canGoBack={false} options={options} />));
    return bridge.ios?.standardAppearance?.backgroundColor;
  };
  const page = { headerTransparent: true, headerOnPage: true };
  try {
    expect(background("phone", page)).toBe("rgba(25, 25, 25, 0.97)");
    expect(background("phone", { ...page, contentStyle: { backgroundColor: "transparent" } })).toBe(
      "rgba(25, 25, 25, 0.97)",
    );
    expect(background("phone", { ...page, contentStyle: { backgroundColor: "#212121" } })).toBe(
      "rgba(33, 33, 33, 0.97)",
    );
    expect(background("phone", { headerTransparent: true })).toBeUndefined();
    expect(background("pad", page)).toBeUndefined();
  } finally {
    bridge.deviceType = "phone";
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("fades content below a bar in the page's colour, and nowhere else", () => {
  const fade = (options: ComponentProps<typeof PageHeaderFade>["options"], height?: number) =>
    renderToStaticMarkup(
      <HeaderHeightContext value={height}>
        <PageHeaderFade options={options} />
      </HeaderHeightContext>,
    );
  const page = { headerTransparent: true, headerOnPage: true };
  expect(fade(page, 116)).toContain("&quot;top&quot;:116,&quot;height&quot;:10");
  expect(fade(page, 116)).toContain("rgba(25, 25, 25, 0.97), rgba(25, 25, 25, 0)");
  expect(fade(page)).toBe("");
  expect(fade({ ...page, headerShown: false }, 62)).toBe("");
  expect(fade({ headerTransparent: true }, 116)).toBe("");
  expect(fade({ headerOnPage: true }, 116)).toBe("");
});
