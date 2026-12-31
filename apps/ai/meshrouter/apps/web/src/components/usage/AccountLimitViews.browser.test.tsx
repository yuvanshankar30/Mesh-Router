import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { DEFAULT_CLIENT_SETTINGS } from "@meshrouter/contracts/settings";
import type * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import { SidebarUsageRing } from "../sidebar/SidebarUsageRing";
import { SidebarProvider } from "../ui/sidebar";
import { UsageLimitsSection } from "./UsageLimits";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

// oxlint-disable-next-line meshrouter/no-mock-soup-in-tests -- only the list of connected computers is replaced
vi.mock("../../state/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/presentation")>();
  const Atom = await import("effect/reactivity/Atom");
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      presentationsWithProvidersAtom: Atom.keepAlive(Atom.make(new Map())),
    },
  };
});

const now = Date.parse("2026-01-01T00:00:00.000Z");

function claude(name: string, sessionUsed: number, weeklyUsed: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(name),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${name}@example.com`, label: "Max" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "5-hour",
          usedPercent: sessionUsed,
          resetsAt: "2099-01-01T03:10:00.000Z",
        },
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: weeklyUsed,
          resetsAt: "2099-01-03T00:00:00.000Z",
        },
      ],
    },
  };
}

const presentations = (providers: ReadonlyArray<ServerProvider>) =>
  new Map([
    [
      EnvironmentId.make("primary"),
      {
        entry: { target: { label: "Studio" } },
        connection: { phase: "available" },
        serverConfig: { providers, usageLimitSources: [] },
      },
    ],
  ]);

function publish(providers: ReadonlyArray<ServerProvider>) {
  appAtomRegistry.set(
    environmentPresentations.presentationsWithProvidersAtom as unknown as Atom.Writable<
      ReturnType<typeof presentations>
    >,
    presentations(providers),
  );
}

const withRegistry = (ui: ReactNode) => (
  <RegistryContext.Provider value={appAtomRegistry}>{ui}</RegistryContext.Provider>
);

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-account-row]")];
const windowsOf = (row: HTMLElement) =>
  [...row.querySelectorAll<HTMLElement>("[data-limit-window]")].map((block) => ({
    tone: block.dataset.tone,
    text: block.textContent,
    bar: block.querySelector<HTMLElement>("[data-limit-bar]")?.style.width,
  }));

it.each([1, 3, 10])(
  "shows %i accounts as that many rows, each with its own bars",
  async (count) => {
    const providers = Array.from({ length: count }, (_, index) =>
      claude(`user${String(index).padStart(2, "0")}`, index * 7, index * 3),
    );
    await using _screen = await render(
      withRegistry(<UsageLimitsPooled now={now} presentations={presentations(providers)} />),
    );
    await expect.poll(() => rows().length).toBe(count);
    for (const [index, row] of rows().entries()) {
      expect(windowsOf(row).map((window) => window.bar)).toEqual([
        `${100 - index * 7}%`,
        `${100 - index * 3}%`,
      ]);
      expect(row.textContent).toContain(`user${String(index).padStart(2, "0")}`);
    }
    // No average over the accounts anywhere: the heading holds the provider only.
    expect(document.querySelector("h2")?.textContent).toBe("Claude");
  },
);

it.each([
  { showUsed: false, words: ["31% left", "10% left"], bars: ["31%", "10%"] },
  { showUsed: true, words: ["69% used", "90% used"], bars: ["69%", "90%"] },
])(
  "colors by what is left and words it by the setting (used: $showUsed)",
  async ({ showUsed, words, bars }) => {
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, usageLimitsShowUsed: showUsed });
    using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
    await using _screen = await render(
      withRegistry(
        <UsageLimitsPooled now={now} presentations={presentations([claude("a", 69, 90)])} />,
      ),
    );
    await expect.poll(() => rows().length).toBe(1);
    const shown = windowsOf(rows()[0]!);
    expect(shown.map((window) => window.tone)).toEqual(["neutral", "error"]);
    expect(shown.map((window) => window.bar)).toEqual(bars);
    for (const [index, word] of words.entries()) expect(shown[index]?.text).toContain(word);
  },
);

it("keeps the plan, hidden email and computers in the row's pop-up", async () => {
  await using screen = await render(
    withRegistry(
      <UsageLimitsPooled now={now} presentations={presentations([claude("sam", 70, 1)])} />,
    ),
  );
  await screen.getByRole("button", { name: /sam.*30% left/ }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  expect(dialog.element().textContent).toContain("Max");
  expect(dialog.element().textContent).toContain("Studio");
  await expect
    .element(dialog.getByRole("button", { name: "Toggle account email visibility" }))
    .toBeVisible();
  expect(rows()[0]!.textContent).not.toContain("example.com");
});

it("shows the tightest window of any account on a ring that keeps its size", async () => {
  publish([claude("alex", 10, 10), claude("kim", 40, 40), claude("sam", 64, 95)]);
  await using screen = await render(
    withRegistry(
      <SidebarProvider style={{ "--sidebar-width": "13rem" } as React.CSSProperties}>
        <div className="flex w-(--sidebar-width) items-center">
          <div className="w-full">A very long account name that takes all the room there is</div>
          <SidebarUsageRing onOpenUsage={() => {}} />
        </div>
      </SidebarProvider>,
    ),
  );
  const ring = screen.getByRole("button", { name: "sam, Weekly, 5% left" });
  await expect.element(ring).toBeVisible();
  expect(ring.element().getBoundingClientRect().width).toBe(32);
  // The arc is painted red: a class alone can lose to the sidebar's own icon color.
  const red = document.body.appendChild(document.createElement("span"));
  red.className = "text-error";
  const arc = ring.element().querySelector("circle:last-of-type")!;
  expect(getComputedStyle(arc).stroke).toBe(getComputedStyle(red).color);
  red.remove();

  await ring.click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  expect(dialog.element().textContent).toContain("alex");
  expect(dialog.element().textContent).toContain("kim");
  await expect.element(dialog.getByRole("button", { name: "Open Usage" })).toBeVisible();
  expect(dialog.element().querySelectorAll("[data-account-row]")).toHaveLength(3);
});

it("keeps the name of a limit whole when its reset time has no room", async () => {
  publish([claude("alex", 10, 20)]);
  await using screen = await render(
    withRegistry(
      <div style={{ width: 210 }}>
        <UsageLimitsSection
          selectedEnvironmentIds={null}
          hiddenProviders={new Set()}
          accessPrompts={[]}
        />
      </div>,
    ),
  );
  const name = screen.getByText("5-hour").element();
  expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
  const reset = screen
    .getByText(/^Resets/)
    .first()
    .element();
  expect(reset.scrollWidth).toBeGreaterThan(reset.clientWidth);
});

it("asks about agent usage below the limits already known, so they do not move", async () => {
  publish([claude("alex", 10, 20)]);
  await using screen = await render(
    withRegistry(
      <UsageLimitsSection
        selectedEnvironmentIds={null}
        hiddenProviders={new Set()}
        accessPrompts={[
          {
            environmentId: EnvironmentId.make("primary"),
            environmentLabel: "Studio",
            instanceId: ProviderInstanceId.make("grok"),
            driver: ProviderDriverKind.make("grok"),
          },
        ]}
      />,
    ),
  );
  await expect.element(screen.getByRole("heading", { name: "Show agent usage?" })).toBeVisible();
  await expect.poll(() => rows().length).toBe(1);
  const question = screen.getByRole("heading", { name: "Show agent usage?" }).element();
  expect(rows()[0]!.getBoundingClientRect().bottom).toBeLessThan(
    question.getBoundingClientRect().top,
  );
});

it("draws the limits once the accounts from usage sources are in, so nothing moves down", async () => {
  appAtomRegistry.set(
    environmentPresentations.presentationsWithProvidersAtom as never,
    new Map([
      [
        EnvironmentId.make("primary"),
        {
          entry: { target: { label: "Studio" } },
          connection: { phase: "connected" },
          serverConfig: { providers: [claude("alex", 10, 20)] },
        },
      ],
    ]) as never,
  );
  await using screen = await render(
    withRegistry(
      <UsageLimitsSection
        selectedEnvironmentIds={null}
        hiddenProviders={new Set()}
        accessPrompts={[]}
      />,
    ),
  );
  expect(screen.container.querySelector("[data-limits-outline]")).not.toBeNull();
  expect(rows()).toHaveLength(0);
  // An older server never sends them.
  await expect.poll(() => rows().length).toBe(1);
});

it("draws the table's outline, not an empty page, until a computer has answered", async () => {
  appAtomRegistry.set(
    environmentPresentations.presentationsWithProvidersAtom as never,
    new Map([
      [
        EnvironmentId.make("primary"),
        {
          entry: { target: { label: "Studio" } },
          connection: { phase: "connecting" },
          serverConfig: null,
        },
      ],
    ]) as never,
  );
  await using screen = await render(
    withRegistry(
      <UsageLimitsSection
        selectedEnvironmentIds={null}
        hiddenProviders={new Set()}
        accessPrompts={[]}
      />,
    ),
  );
  const outline = () => screen.container.querySelector("[data-limits-outline]");
  expect(outline()).not.toBeNull();
  await act(() => publish([claude("alex", 10, 20)]));
  expect(outline()).toBeNull();
  expect(rows()).toHaveLength(1);
});
