/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real widget rendered to text; its native views cannot load in node */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { WidgetEnvironment } from "expo-widgets";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type { SubscriptionUsageSnapshot, WidgetLimitAccount } from "./subscriptionUsageSnapshot";

const widget = vi.hoisted(() => ({
  render: null as
    | ((props: SubscriptionUsageSnapshot, environment: WidgetEnvironment) => ReactNode)
    | null,
}));

vi.mock("expo-widgets", () => ({
  createWidget: (_name: string, render: typeof widget.render) => {
    widget.render = render;
  },
}));
vi.mock("@expo/ui/swift-ui", () => {
  const box = ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>;
  return {
    HStack: box,
    VStack: box,
    Text: box,
    Image: () => null,
    Spacer: () => null,
    ProgressView: ({ value }: { readonly value: number }) => <progress value={value} />,
  };
});
vi.mock("@expo/ui/swift-ui/modifiers", () =>
  Object.fromEntries(
    [
      "accessibilityElement",
      "accessibilityLabel",
      "containerBackground",
      "environment",
      "font",
      "foregroundStyle",
      "frame",
      "lineLimit",
      "progressViewStyle",
      "tint",
      "widgetURL",
    ].map((name) => [name, () => null]),
  ),
);

await import("./SubscriptionUsage");

const now = Date.parse("2026-01-10T12:00:00.000Z");
const future = now + 3_600_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
const window = (
  kind: "session" | "weekly" | "monthly",
  label: string,
  accounts: readonly WidgetLimitAccount[],
) => ({ kind, label, remaining: 50, reset: "", accounts: [...accounts] });
const snapshot = (
  providers: ReadonlyArray<{
    name: string;
    windows: SubscriptionUsageSnapshot["providers"][number]["windows"];
  }>,
): SubscriptionUsageSnapshot => ({
  checkedAt: now,
  providers: providers.map((provider) => ({
    ...provider,
    detail: "Subscription remaining",
    expiresAt: future,
    totalWindows: provider.windows.length,
  })),
});

const texts = (
  props: SubscriptionUsageSnapshot,
  family: string,
  configuration?: Record<string, string>,
) =>
  renderToStaticMarkup(
    <>{widget.render!(props, { widgetFamily: family, configuration } as WidgetEnvironment)}</>,
  )
    .split(/<[^>]+>/)
    .map((text) => text.trim())
    .filter(Boolean);

/** Eight Claude accounts, each with less left than the one before. */
const eight = Array.from({ length: 8 }, (_, index) => `user${index}`);
const full = snapshot([
  {
    name: "Claude",
    windows: [
      window(
        "session",
        "5-hour",
        eight.map((name, index) => ({ name, remaining: 90 - index * 10, reset: "3:00 PM" })),
      ),
      window(
        "weekly",
        "Weekly",
        eight.map((name) => ({ name, remaining: 95 })),
      ),
    ],
  },
]);

it("gives each account a line in the medium widget, and counts the rest", () => {
  const shown = texts(full, "systemMedium");
  // The three with the least left, still in name order.
  expect(shown.filter((text) => text.startsWith("user"))).toEqual(["user5", "user6", "user7"]);
  expect(shown.filter((text) => text.startsWith("5 more in "))).toHaveLength(1);
  expect(shown).toContain("3:00 PM");
});

it("shows the two accounts with the least left in the small widget", () => {
  const shown = texts(
    snapshot([
      { name: "Claude", windows: full.providers[0]!.windows },
      { name: "Codex", windows: [] },
    ]),
    "systemSmall",
  );
  expect(shown).not.toContain("Codex");
  expect(shown.filter((text) => text.startsWith("user"))).toEqual([
    "user7 · Claude",
    "user6 · Claude",
  ]);
  expect(shown).toContain("5-hour 20%");
  expect(shown).toContain("Weekly 95%");
  expect(shown.filter((text) => text.startsWith("6 more in "))).toHaveLength(1);
});

it("says which limit an account does not report, and shows a free plan its own", () => {
  const shown = texts(
    snapshot([
      { name: "Claude", windows: [window("weekly", "Weekly", [{ name: "alex", remaining: 5 }])] },
      { name: "Codex", windows: [window("monthly", "Monthly", [{ name: "lee", remaining: 40 }])] },
    ]),
    "systemLarge",
  );
  expect(shown).toContain("No 5-hour limit reported");
  expect(shown.filter((text) => text === "No weekly limit reported")).toEqual([]);
  expect(shown).toContain("Monthly");
  expect(shown).toContain("40%");
});

it("names the app before it has published anything", () => {
  const shown = texts({} as SubscriptionUsageSnapshot, "systemMedium").join("\n");
  expect(shown).toContain("Open MeshRouter to connect");
  expect(shown).not.toMatch(/\bMesh\b/);
});

it("still reads a snapshot stored without accounts", () => {
  const stored = snapshot([
    { name: "Codex", windows: [{ label: "5-hour", kind: "session", remaining: 60, reset: "" }] },
  ]);
  const shown = texts(stored, "systemMedium");
  expect(shown).toContain("Codex");
  expect(shown).toContain("60%");
});

it("asks for the app once the numbers are too old", () => {
  const old = snapshot([
    { name: "Codex", windows: [window("session", "5-hour", [{ name: "alex", remaining: 60 }])] },
  ]);
  old.providers[0]!.expiresAt = now - 1;
  const shown = texts(old, "systemMedium");
  expect(shown.filter((text) => text.endsWith(" to refresh"))).toHaveLength(1);
  expect(shown).not.toContain("60%");
});

it("draws only the limit the person chose, and does not call the other one unreported", () => {
  const chosen = (claudePeriod: string) => texts(full, "systemMedium", { claudePeriod });
  expect(chosen("session")).toContain("5-hour");
  expect(chosen("session")).not.toContain("Weekly");
  expect(chosen("weekly")).toContain("Weekly");
  expect(chosen("weekly")).not.toContain("5-hour");
  for (const period of ["session", "weekly"])
    expect(chosen(period).filter((text) => text.endsWith("limit reported"))).toEqual([]);
});

it("keeps the accounts with fresh numbers when another one's are too old", () => {
  const shown = texts(
    snapshot([
      {
        name: "Claude",
        windows: [
          window("session", "5-hour", [
            { name: "alex", remaining: 70, checkedAt: now, expiresAt: future },
            { name: "sam", remaining: 5, checkedAt: now - future, expiresAt: now - 1 },
          ]),
        ],
      },
    ]),
    "systemMedium",
  );
  expect(shown).toContain("70%");
  expect(shown).toContain("sam");
  expect(shown).not.toContain("5%");
  expect(shown.filter((text) => text.endsWith(" to refresh"))).toHaveLength(1);
});
