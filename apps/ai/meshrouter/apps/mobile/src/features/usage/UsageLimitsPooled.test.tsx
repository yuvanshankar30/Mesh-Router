/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real cards rendered to text; the native views they draw with are stood in */
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  presentations: new Map(),
  selected: null as ReadonlySet<string> | null,
  waited: false,
}));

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
vi.mock("../../lib/clock", () => ({
  useNowMinuteMs: () => now,
  useDeadlinePassed: (deadline: number | null) => deadline !== null && state.waited,
}));
vi.mock("./UsageLimitsSection", () => ({
  ManageUsageLink: () => null,
  ResetCredits: () => null,
}));

import { UsageLimitAccountScreen, UsageLimitsSection } from "./UsageLimitsPooled";

const now = Date.parse("2026-01-10T12:00:00.000Z");

const window = (kind: "session" | "weekly", usedPercent: number) =>
  kind === "session"
    ? { id: "five_hour", kind, label: "5-hour", usedPercent }
    : { id: "seven_day", kind, label: "Weekly", usedPercent };

const provider = (
  displayName: string,
  sessionUsed: number,
  weeklyUsed: number,
  overrides: Partial<ServerProvider> = {},
) =>
  ({
    instanceId: ProviderInstanceId.make(displayName.replaceAll(/[^a-zA-Z0-9]/g, "_")),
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
      windows: [window("session", sessionUsed), window("weekly", weeklyUsed)],
    },
    ...overrides,
  }) satisfies ServerProvider;

function show(...providers: readonly ServerProvider[]) {
  state.selected = null;
  state.waited = false;
  state.presentations = new Map([
    [
      EnvironmentId.make("env-a"),
      { entry: { target: { label: "Laptop" } }, serverConfig: { providers } },
    ],
  ]);
}

const renderLimits = (selected: ReadonlySet<EnvironmentId> | null = null) =>
  renderToStaticMarkup(
    <UsageLimitsSection now={now} failedLabels={[]} selectedEnvironmentIds={selected} />,
  );
const textsOf = (markup: string) =>
  markup
    .split(/<[^>]+>/)
    .map((text) => text.trim())
    .filter(Boolean);
const count = (markup: string, text: string) => markup.split(text).length - 1;

it.each([1, 3, 8])("gives each of %i accounts its own two bars", (size) => {
  const names = Array.from({ length: size }, (_, index) => `user${index}`);
  show(...names.map((name) => provider(`${name}@example.com`, 20, 40)));
  const markup = renderLimits();
  const texts = textsOf(markup);
  expect(count(markup, "bg-bar-track")).toBe(size * 2);
  for (const name of names) expect(texts.filter((text) => text === name)).toHaveLength(1);
  expect(texts.filter((text) => text === "80% left")).toHaveLength(size);
  expect(texts.filter((text) => text === "60% left")).toHaveLength(size);
  expect(markup).not.toContain("back in");
  expect(markup).not.toContain("@");
});

it("keeps an unavailable provider with empty windows in the no-limits list", () => {
  show(
    provider("alex", 0, 0, {
      availability: "unavailable",
      usageLimits: { checkedAt: "2026-01-10T11:00:00.000Z", windows: [] },
    }),
  );
  const markup = renderLimits();
  expect(markup).toContain("alex");
  expect(markup).toContain("No limits reported.");
  expect(markup).not.toContain("No 5-hour limit reported");
});

it.each(["claudeAgent", "codex"])(
  "shows both missing limits for a readable empty %s account",
  (driver) => {
    show(
      provider("alex", 0, 0, {
        driver: ProviderDriverKind.make(driver),
        usageLimits: { checkedAt: "2026-01-10T11:00:00.000Z", windows: [] },
      }),
    );
    const markup = renderLimits();
    expect(markup).toContain("No 5-hour limit reported");
    expect(markup).toContain("No weekly limit reported");
    expect(markup).not.toContain("No limits reported.");
  },
);

it("keeps the actual limits when a second computer has a newer empty report", () => {
  const auth = { status: "authenticated", email: "alex@example.com" } as const;
  show(provider("alex", 20, 40, { auth }));
  state.presentations.set(EnvironmentId.make("env-b"), {
    entry: { target: { label: "Desktop" } },
    serverConfig: {
      providers: [
        provider("alex", 0, 0, {
          auth,
          usageLimits: { checkedAt: "2026-01-10T11:45:00.000Z", windows: [] },
        }),
      ],
    },
  });
  const markup = renderLimits();
  expect(count(markup, "bg-bar-track")).toBe(2);
  expect(markup).not.toContain("No 5-hour limit reported");
  expect(markup).not.toContain("No limits reported.");
});

it("is read one window at a time", () => {
  show(provider("alex", 20, 95));
  const markup = renderLimits();
  expect(markup).toContain('aria-label="alex, 5-hour, 80% left"');
  expect(markup).toContain('aria-label="alex, Weekly, 5% left"');
  expect(count(markup, "bg-status-failed")).toBe(1);
});

it("puts Claude before Codex, whichever was found first", () => {
  show(provider("kim", 0, 0, { driver: ProviderDriverKind.make("codex") }), provider("alex", 0, 0));
  const texts = textsOf(renderLimits());
  expect(texts.indexOf("Claude")).toBeLessThan(texts.indexOf("Codex"));
});

it("keeps the empty state blank until it has lasted", () => {
  show();
  state.presentations = new Map();
  expect(renderLimits()).toContain("opacity-0");
  state.waited = true;
  const markup = renderLimits();
  expect(markup).not.toContain("opacity-0");
  expect(markup).toContain("Connect a computer to see usage.");
  expect(markup).not.toContain("Select a computer");
});

it("opens an account on its 5-hour line above its Weekly one", () => {
  show(provider("alex@example.com (team)", 20, 40), provider("sam", 0, 0));
  const markup = renderToStaticMarkup(
    <UsageLimitAccountScreen
      route={{
        params: { accountKey: "env-a:alex_example_com__team_", environmentIds: null },
      }}
    />,
  );
  const texts = textsOf(markup);
  expect(texts).toContain("alex · team");
  expect(texts.filter((text) => text === "Weekly" || text === "5-hour")).toEqual([
    "5-hour",
    "Weekly",
  ]);
  expect(count(markup, "bg-bar-track")).toBe(2);
  expect(markup).not.toContain("of the pool");
  expect(markup).not.toContain("alex@example.com");
});
