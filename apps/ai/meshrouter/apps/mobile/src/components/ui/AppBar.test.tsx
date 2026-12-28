import { act, createContext, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const header = vi.hoisted(() => ({ options: {} as Record<string, unknown>, bar: [] as unknown[] }));

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => props.children,
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mSource, useLocale: () => "en" };
});
vi.mock("@react-navigation/native", () => ({
  NavigationContext: createContext(undefined),
  NavigationRouteContext: createContext(undefined),
}));
// Like React Navigation's setOptions, each write merges over the screen's earlier options.
vi.mock("../../native/StackHeader", () => ({
  NativeStackScreenOptions: (props: { readonly options: Record<string, unknown> }) => {
    header.options = { ...header.options, ...props.options };
    return null;
  },
  useScreenOptionsWriter: () => null,
}));
vi.mock("./Toolbar", () => {
  const Toolbar = (props: { readonly children?: ReactNode }) => props.children;
  return { Toolbar: Object.assign(Toolbar, { Button: () => null, Custom: () => null }) };
});
vi.mock("./AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("./nativeHeaderMenu.ios", () => ({
  createNativeHeaderMenu: (menu: { title: string; items: { title: string }[] }) => {
    header.bar.push([menu.title, ...menu.items.map((item) => item.title)]);
    return null;
  },
}));
vi.mock("./ScreenHeaderButton", () => ({
  ScreenHeaderButton: (props: { readonly accessibilityLabel: string }) => {
    header.bar.push(props.accessibilityLabel);
    return null;
  },
}));
vi.mock("./useControlTheme", () => ({ useControlTheme: () => ({ colors: {} }) }));
vi.mock("../../native/NativeWorkspaceColumns", () => ({
  useNativeWorkspaceColumnsSupported: () => false,
}));
vi.mock("../../native/native-layout-metrics", () => ({ useDeviceType: () => "phone" }));
vi.mock("../../native/use-native-mail-search-toolbar", () => ({
  useNativeMailSearchToolbar: () => false,
}));
vi.mock("../../features/layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../../features/layout/useSidebarToggle", () => ({ useSidebarToggle: () => null }));
vi.mock("../../features/layout/inspector-bar-store", () => ({
  InspectorCloseContext: createContext(null),
}));
vi.mock("../../features/layout/native-mail-search-toolbar", () => ({
  createNativeMailSearchToolbarItem: () => null,
  NATIVE_MAIL_SEARCH_TOOLBAR_SUPPORTED: false,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));

import { AppBar } from "./AppBar";

let root: Root | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  header.options = {};
});

it("turns swipe-back on again when a guarded form has nothing left to lose", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const appBarRoot = createRoot(document.createElement("div"));
  root = appBarRoot;
  const render = (guardBack: boolean) =>
    act(() =>
      appBarRoot.render(<AppBar title="Edit task" onBack={() => {}} guardBack={guardBack} />),
    );

  render(true);
  expect(header.options).toMatchObject({ gestureEnabled: false, headerBackVisible: false });

  render(false);
  expect(header.options).toMatchObject({ gestureEnabled: true, headerBackVisible: true });
});

it.each([
  {
    paneWidth: 390,
    shown: "Prepare the…",
    bar: ["Details", ["More actions", "Files", "Git", "Terminal"]],
  },
  {
    paneWidth: 700,
    shown: "Prepare the winter release",
    bar: ["Files", "Details", ["Git"], ["Terminal"]],
  },
])("leaves the chat's title room at $paneWidth points", ({ paneWidth, shown, bar }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  header.bar = [];
  const appBarRoot = createRoot(document.createElement("div"));
  root = appBarRoot;
  const action = { icon: "folder", onPress: () => {} } as const;
  act(() =>
    appBarRoot.render(
      <AppBar
        title="Prepare the winter release"
        titleMenu={{ paneWidth, items: [{ id: "rename", title: "Rename", onPress: () => {} }] }}
        actions={[
          { ...action, accessibilityLabel: "Files" },
          { ...action, accessibilityLabel: "Details", staysInBar: true },
        ]}
        menus={[
          { title: "Git", icon: "folder", items: [] },
          { title: "Terminal", icon: "folder", items: [] },
        ]}
      />,
    ),
  );
  expect(header.bar).toEqual(expect.arrayContaining(bar));
  expect(header.bar).toHaveLength(bar.length);
  // UIKit shows the first line only.
  expect(String(header.options.title).split("\n")[0]).toBe(shown);
});
