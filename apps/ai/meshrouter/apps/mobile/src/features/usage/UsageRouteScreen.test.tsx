/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real page rendered in a test DOM; what it reads and draws with is stood in */
import { USAGE_CONTRACT_VERSION } from "@meshrouter/contracts/usage";
import { type MergedUsage, mergeUsage } from "@meshrouter/shared/usageMerge";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const { Children, Nothing, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { readonly children?: ReactNode }) => children,
  Nothing: () => null,
  mocks: {
    usage: null as unknown,
    scanningShown: false,
    refreshed: null as (() => void) | null,
    refreshControl: null as (() => void) | null,
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  Pressable: Children,
  useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
}));
vi.mock("react-native-reanimated", () => {
  const animation = { delay: () => animation, duration: () => animation, reduceMotion: () => 0 };
  return { default: { View: Children }, FadeIn: animation, ReduceMotion: { System: 0 } };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({}),
  useRoute: () => ({ params: { tab: "usage" } }),
}));
vi.mock("../../state/usage", () => ({ useUsage: () => mocks.usage }));
vi.mock("../../state/environmentSymbol", () => ({ useEnvironmentSymbol: () => () => "" }));
vi.mock("../../state/wrapped-notice", () => ({ useWrappedUnopened: () => false }));
vi.mock("../../native/v5-workspace-context", async () => {
  const { createContext } = await import("react");
  return { NativeWorkspaceTabActivityContext: createContext(null) };
});
vi.mock("../layout/workspace-content-width", () => ({
  useWorkspaceSettledContentWidth: () => 390,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en-US" }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: Nothing }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: Nothing }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <span data-class={className}>{children}</span>
  ),
}));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: Nothing }));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({
    children,
    refreshControl,
  }: {
    children?: ReactNode;
    refreshControl?: { props: { onRefresh: () => void } };
  }) => {
    mocks.refreshControl = refreshControl?.props.onRefresh ?? null;
    return children;
  },
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    selected,
    onSelect,
  }: {
    options: ReadonlyArray<{ value: string | number; label: string }>;
    selected: string | number;
    onSelect: (value: string | number) => void;
  }) =>
    options.map((option) => (
      <button
        key={option.value}
        aria-pressed={option.value === selected}
        onClick={() => onSelect(option.value)}
      >
        {option.label}
      </button>
    )),
}));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: Nothing }));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("../settings/components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("./ChatGptUsageSummary", () => ({ ChatGptUsageSummary: Nothing }));
vi.mock("./UsageAccessCard", () => ({ UsageAccessCard: Nothing }));
vi.mock("./UsageDailyChart", () => ({ UsageDailyChart: Nothing }));
vi.mock("./UsageLimitsPooled", () => ({ UsageLimitsSection: Nothing }));
vi.mock("../../lib/useWaitShown", () => ({ useWaitShown: () => mocks.scanningShown }));
vi.mock("./UsageLimitsSection", () => ({
  useRefreshLimits: () => ({
    now: 0,
    refreshing: false,
    failedLabels: [],
    refresh: async () => {},
  }),
}));

import { UsageRouteScreen } from "./UsageRouteScreen";

/** `marker` shows which answer is on screen. */
const answer = (marker: string): MergedUsage => ({
  ...mergeUsage([], USAGE_CONTRACT_VERSION),
  duplicateSources: [marker],
});

function usage(state: "answered" | "loading", marker: string, environmentId = "env") {
  const loaded = state === "answered";
  const environment = {
    environmentId,
    label: "Laptop",
    isConnected: true,
    canReadDiagnostics: true,
    accessRequests: [],
    error: null,
    summary: loaded ? { sources: [] } : null,
  };
  mocks.usage = {
    merged: answer(marker),
    environments: [environment],
    selectedEnvironments: [environment],
    isPending: !loaded,
    isPartial: false,
    refresh: () => new Promise<void>((resolve) => (mocks.refreshed = resolve)),
  };
}

let container: HTMLDivElement;
let root: Root;
let renders = 0;
// A new prop each time, so that the screen reads the mocked answer again.
const render = () => act(() => root.render(<UsageRouteScreen headerTrailing={(renders += 1)} />));
const press = (label: string) =>
  act(() =>
    [...container.querySelectorAll("button")]
      .find((button) => button.textContent === label)!
      .click(),
  );
const text = () => container.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.scanningShown = false;
  // The chart names its first and last day.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, 30, 12));
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps the old totals and chart until the window picked next has answered", () => {
  usage("answered", "thirty");
  render();
  expect(text()).toContain("thirty");
  expect(text()).toContain("Jan 1Jan 30");

  usage("loading", "nothing");
  press("7d");
  expect(text()).toContain("thirty");
  expect(text()).toContain("Jan 1Jan 30");
  expect(text()).not.toContain("nothing");
  expect(text()).not.toContain("Scanning");

  usage("answered", "seven");
  render();
  expect(text()).toContain("seven");
  expect(text()).toContain("Jan 24Jan 30");
  expect(text()).not.toContain("thirty");
});

it("drops the old totals when the selected computers change during a window switch", () => {
  usage("answered", "old computer");
  render();
  usage("loading", "pending");
  press("7d");
  usage("loading", "pending", "other");
  render();
  expect(text()).not.toContain("old computer");
});

it("ignores a late 24h refresh while switching from an answered week to a month", async () => {
  usage("answered", "day totals");
  render();
  press("24h");
  vi.advanceTimersByTime(3600000);
  act(() => mocks.refreshControl!());
  usage("answered", "week totals");
  press("7d");
  usage("loading", "pending");
  press("30d");
  expect(text()).toContain("week totals");
  await act(async () => mocks.refreshed!());
  expect(text()).toContain("week totals");
  expect(text()).not.toContain("day totals");
});

it("says it is scanning only on a first load that lasts", () => {
  usage("loading", "nothing");
  render();
  const scanning = () =>
    [...container.querySelectorAll("span")].find((span) =>
      span.textContent?.startsWith("Scanning"),
    )!.dataset.class;
  expect(scanning()).toContain("opacity-0");
  mocks.scanningShown = true;
  render();
  expect(scanning()).not.toContain("opacity-0");
});
