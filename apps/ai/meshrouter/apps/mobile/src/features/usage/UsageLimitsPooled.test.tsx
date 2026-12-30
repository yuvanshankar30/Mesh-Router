/* oxlint-disable t3code/no-mock-soup-in-tests -- the real cards rendered to text; the native views they draw with are stood in */
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ presentations: new Map() }));

type ViewProps = {
  readonly accessibilityLabel?: string;
  readonly className?: string;
  readonly children?: ReactNode;
};
const viewMock = vi.hoisted(() => (tag: "button" | "div" | "span") => (props: ViewProps) => {
  const Tag = tag;
  return (
    <Tag aria-label={props.accessibilityLabel} className={props.className}>
      {props.children}
    </Tag>
  );
});

vi.mock("react-native", () => ({
  Pressable: viewMock("button"),
  View: viewMock("div"),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: string) => (atom === "presentations" ? state.presentations : false),
}));
vi.mock("../../state/preferences", () => ({ usageLimitsShowUsedAtom: "showUsed" }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: "presentations" },
}));
vi.mock("../../native/v5-workspace-context", async () => ({
  NativeWorkspaceTabActivityContext: (await import("react")).createContext(null),
}));
vi.mock("../home/home-route-visibility", () => ({
  useAtomValueWhileVisible: () => state.presentations,
}));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: viewMock("div") }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: viewMock("div") }));
vi.mock("../../components/ui/AppText", () => ({ AppText: viewMock("span") }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => now }));
vi.mock("./UsageLimitsSection", () => ({
  ManageUsageLink: () => null,
  ResetCredits: () => null,
}));

import { UsageLimitAccountScreen, UsageLimitsSection } from "./UsageLimitsPooled";

const now = Date.parse("2026-01-10T12:00:00.000Z");

const provider = (displayName: string, sessionUsed: number, weeklyUsed: number) =>
  ({
    instanceId: ProviderInstanceId.make(displayName.replaceAll(/[^a-zA-Z]/g, "_")),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-10T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-10T11:00:00.000Z",
      windows: [
        { id: "five_hour", kind: "session", label: "5-hour", usedPercent: sessionUsed },
        { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: weeklyUsed },
      ],
    },
  }) satisfies ServerProvider;

function show(...providers: readonly ServerProvider[]) {
  state.presentations = new Map([
    [
      EnvironmentId.make("env-a"),
      { entry: { target: { label: "Laptop" } }, serverConfig: { providers } },
    ],
  ]);
}

const renderLimits = () =>
  renderToStaticMarkup(
    <UsageLimitsSection now={now} failedLabels={[]} selectedEnvironmentIds={null} />,
  );
const textsOf = (markup: string) =>
  markup
    .split(/<[^>]+>/)
    .map((text) => text.trim())
    .filter(Boolean);
const count = (markup: string, text: string) => markup.split(text).length - 1;

it("draws one bar per window and names each account once", () => {
  show(
    provider("alex@example.com (team)", 20, 20),
    provider("sam@example.com", 0, 0),
    provider("kim@example.com", 0, 70),
  );
  const markup = renderLimits();
  const texts = textsOf(markup);
  expect(count(markup, "bg-bar-track")).toBe(2);
  for (const name of ["alex", "sam", "kim"]) {
    expect(texts.filter((text) => text === name)).toHaveLength(1);
  }
  expect(texts.filter((text) => /^[123]$/.test(text))).toEqual([]);
  expect(markup).not.toContain("@");
});

it("marks an empty account while the average is fine", () => {
  show(provider("alex", 0, 0), provider("sam", 0, 100));
  const markup = renderLimits();
  expect(markup).not.toContain("bg-status-");
  expect(markup).toMatch(/text-status-failed[^>]*>0%</);
});

it("makes the window the button when there is one account", () => {
  show(provider("alex", 0, 95));
  const markup = renderLimits();
  expect(textsOf(markup)).not.toContain("Accounts");
  expect(count(markup, "<button")).toBe(2);
  expect(count(markup, "bg-status-failed")).toBe(1);
});

it("keeps the tag of a lone account named after its provider", () => {
  show(provider("Claude (Work)", 0, 0));
  const texts = textsOf(renderLimits());
  expect(texts).toContain("Work");
  expect(texts.filter((text) => text === "Claude")).toHaveLength(1);
});

it("opens an account on the window that was tapped, with the others below", () => {
  show(provider("alex@example.com (team)", 20, 40), provider("sam", 0, 0));
  const markup = renderToStaticMarkup(
    <UsageLimitAccountScreen
      route={{
        params: {
          accountKey: "env-a:alex_example_com__team_",
          windowId: "seven_day",
          windowKind: "weekly",
          environmentIds: null,
        },
      }}
    />,
  );
  const texts = textsOf(markup);
  expect(texts).toContain("alex · team");
  expect(texts.filter((text) => text === "Weekly" || text === "5-hour")).toEqual([
    "Weekly",
    "5-hour",
  ]);
  expect(count(markup, "bg-bar-track")).toBe(2);
  expect(markup).not.toContain("alex@example.com");
});
