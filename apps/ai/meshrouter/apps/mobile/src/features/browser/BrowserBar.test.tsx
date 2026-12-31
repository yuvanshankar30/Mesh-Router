/* oxlint-disable meshrouter/no-mock-soup-in-tests -- draws the native bar in jsdom: its views are stubbed, the bar is real */
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const { row } = vi.hoisted(() => ({
  row: { onLayout: null as null | ((event: unknown) => void) },
}));

const { Children } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { absoluteFill: {}, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 402 }),
  View: (props: { children?: ReactNode; onLayout?: (event: unknown) => void }) => {
    if (props.onLayout) row.onLayout = props.onLayout;
    return <>{props.children}</>;
  },
  Pressable: (props: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  TextInput: () => null,
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Children },
  interpolate: () => 0,
  useAnimatedStyle: () => ({}),
  useDerivedValue: () => ({ value: 0 }),
  useReducedMotion: () => false,
  withTiming: (value: number) => value,
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-glass-effect", () => ({
  GlassView: Children,
  isGlassEffectAPIAvailable: () => false,
}));
vi.mock("uniwind", () => ({ withUniwind: (component: unknown) => component }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ setOptions: vi.fn() }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ ControlText: Children }));
vi.mock("../../components/ui/LoadingStrip", () => ({
  LoadingStrip: (props: { progress?: number }) => <output>{props.progress}</output>,
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarInset: () => 0 }));
vi.mock("../../lib/reserved-regions", () => ({ deriveSharedTopBand: () => null }));
vi.mock("../../lib/mobileTheme", () => ({
  isDarkThemeColor: () => false,
  themeColorWithAlpha: (color: string) => color,
}));
vi.mock("../../lib/device-type", () => ({ isDuoDevice: () => false }));
vi.mock("../../lib/typography", () => ({ MAX_CONTROL_TEXT_SCALE: 1.4 }));
vi.mock("../../native/v5-workspace-context", async () => {
  const { createContext } = await import("react");
  return { WorkspaceColumnMetricsContext: createContext(null) };
});
vi.mock("../../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeColumnLayoutMetrics: () => null,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));

import { BrowserChrome } from "./BrowserBar";

type Bar = Parameters<typeof BrowserChrome>[0]["bar"];

// What the streamed browser passes: none of the optional page controls.
const streamed: Bar = {
  url: "http://localhost:5173",
  editable: true,
  canGoBack: false,
  onClose: () => {},
  onBack: () => {},
  onReload: () => {},
  onSubmit: () => {},
};

function mount() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  return {
    show: (bar: Partial<Bar>) =>
      act(() =>
        root.render(
          <BrowserChrome bar={{ ...streamed, ...bar }} scrollsUnderBar>
            {() => null}
          </BrowserChrome>,
        ),
      ),
    // The controls, without the small pill the bar shrinks to.
    labels: () =>
      [...container.querySelectorAll("button")]
        .map((candidate) => candidate.getAttribute("aria-label")!)
        .filter((label) => !label.startsWith("Address ")),
    button,
    press: (label: string) => act(() => button(label)!.click()),
    line: () => container.querySelector("output")?.textContent ?? null,
    width: (width: number) =>
      act(() => row.onLayout!({ nativeEvent: { layout: { width, height: 56 } } })),
    close: () => act(() => root.unmount()),
  };
}

afterEach(() => vi.useRealTimers());

it("looks the same for the streamed browser, which passes none of the page controls", () => {
  const screen = mount();
  try {
    screen.show({ canGoBack: true });
    expect(screen.labels()).toEqual(["Close browser", "Back", "Reload page"]);
    expect(screen.line()).toBeNull();
  } finally {
    screen.close();
  }
});

it("turns reload into stop while the page loads", () => {
  const onStop = vi.fn();
  const onReload = vi.fn();
  const screen = mount();
  try {
    screen.show({ loading: true, onStop, onReload, editable: false });
    expect(screen.button("Reload page")).toBeNull();
    screen.press("Stop loading");
    expect(onStop).toHaveBeenCalledOnce();
    screen.show({ loading: false, onStop, onReload });
    screen.press("Reload page");
    expect(onReload).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();
  } finally {
    screen.close();
  }
});

it("shows the arrows only where there is somewhere to go", () => {
  const onForward = vi.fn();
  const screen = mount();
  try {
    screen.show({ canGoForward: false, onForward });
    expect(screen.labels()).toEqual(["Close browser", "Reload page"]);
    screen.show({ canGoBack: true, canGoForward: true, onForward });
    expect(screen.labels()).toEqual(["Close browser", "Back", "Forward", "Reload page"]);
    screen.press("Forward");
    expect(onForward).toHaveBeenCalledOnce();
  } finally {
    screen.close();
  }
});

it("shares the address, and gives the button up before the address gets narrow", () => {
  const onShare = vi.fn();
  const both = { canGoBack: true, canGoForward: true, onForward: () => {}, onShare };
  const screen = mount();
  try {
    screen.show(both);
    screen.press("Share");
    expect(onShare).toHaveBeenCalledOnce();
    // 375 pt leaves 143 pt for the address beside four buttons, 195 pt beside three.
    screen.width(375);
    expect(screen.button("Share")).toBeNull();
    screen.show({ ...both, canGoForward: false });
    expect(screen.button("Share")).not.toBeNull();
    screen.width(402);
    screen.show(both);
    expect(screen.button("Share")).not.toBeNull();
  } finally {
    screen.close();
  }
});

it("draws the loading line only once a load takes 300 ms, and drops it when done", () => {
  vi.useFakeTimers();
  const screen = mount();
  try {
    screen.show({ loading: true, progress: 0.1 });
    act(() => vi.advanceTimersByTime(250));
    expect(screen.line()).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(screen.line()).toBe("0.1");
    screen.show({ loading: true, progress: 0.6 });
    expect(screen.line()).toBe("0.6");
    screen.show({ loading: false, progress: 1 });
    expect(screen.line()).toBeNull();
  } finally {
    screen.close();
  }
});
