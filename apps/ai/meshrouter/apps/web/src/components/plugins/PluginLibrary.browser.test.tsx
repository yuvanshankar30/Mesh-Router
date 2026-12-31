import {
  PluginsError,
  type PluginItem,
  type PluginsOverview,
  type PluginsSearchInput,
} from "@meshrouter/contracts/plugins";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { WS_METHODS } from "@meshrouter/contracts/rpc";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { openCommandPalette } from "~/commandPaletteBus";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  answerRpc,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

// The socket is the only fake layer.
const access = vi.hoisted(() => ({ mayChange: true }));

// oxlint-disable-next-line meshrouter/no-mock-soup-in-tests -- a session without the right: the app keeps the first `fetch` it used, so its answer cannot be swapped per test
vi.mock("../../state/session", async (original) => {
  const session = await original<typeof import("../../state/session")>();
  return {
    ...session,
    useEnvironmentScope: (...input: Parameters<typeof session.useEnvironmentScope>) =>
      session.useEnvironmentScope(...input) && access.mayChange,
    useEnvironmentScopeDenied: (...input: Parameters<typeof session.useEnvironmentScopeDenied>) =>
      session.useEnvironmentScopeDenied(...input) || !access.mayChange,
  };
});

// oxlint-disable-next-line meshrouter/no-mock-soup-in-tests -- swaps the WebSocket driver for fakeEnvironment
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const CODEX = ProviderDriverKind.make("codex");

function item(name: string, more: Partial<PluginItem> = {}): PluginItem {
  return {
    id: `plugin:${name.toLowerCase().replaceAll(" ", "-")}@example-tools`,
    kind: "plugin",
    name,
    description: `${name} for teams who like long words about what they do all day long.`,
    publisher: "Example Co",
    agents: [CLAUDE],
    parts: ["mcp", "skills"],
    ...more,
  };
}

const items = (prefix: string, count: number, from = 1) =>
  Array.from({ length: count }, (_, index) => item(`${prefix} ${index + from}`));

const OVERVIEW: PluginsOverview = {
  sections: [
    { id: "popular", items: items("Popular", 12), total: 40 },
    // The first is already among the popular ones.
    { id: "workflows", items: [item("Popular 1"), ...items("Workflow", 3)], total: 3 },
    { id: "updated", items: items("Fresh", 3), total: 3 },
  ],
  categories: [
    { id: "development", name: "development", count: 12 },
    { id: "database", name: "database", count: 3 },
    { id: "frogs", name: "Frogs", count: 1 },
  ],
  marketplaces: [
    { name: "example-tools", count: 100 },
    { name: "team-tools", count: 2 },
  ],
  total: 102,
  installsAsOf: "2026-12-25T00:00:00.000Z",
  sources: [
    { driver: CLAUDE, state: "fresh" },
    { driver: CODEX, state: "fresh" },
  ],
};

const NOTHING: PluginsOverview = {
  sections: [],
  categories: [],
  marketplaces: [],
  total: 0,
  sources: [],
};

const RESULTS = 128;

/** What the session may do. Off: it may look and no more. */

/** A library of made-up plugins behind every request the page makes. */
function library(overview: PluginsOverview = OVERVIEW) {
  const searches: Array<PluginsSearchInput> = [];
  const registry: Array<{ readonly query: string; readonly cursor?: string }> = [];
  const environment = installFakeEnvironment([], { capabilities: { plugins: true } });
  const answers = [
    answerRpc(WS_METHODS.pluginsOverview, () => Effect.succeed(overview)),
    answerRpc(WS_METHODS.pluginsSearch, (input: PluginsSearchInput) => {
      searches.push(input);
      const total = input.query === "zzz" ? 0 : RESULTS;
      return Effect.succeed({
        items: items("Result", Math.max(0, Math.min(60, total - input.offset)), input.offset + 1),
        total,
      });
    }),
    answerRpc(
      WS_METHODS.pluginsRegistrySearch,
      (input: { readonly query: string; readonly cursor?: string }) => {
        registry.push(input);
        const first = input.cursor === undefined;
        return Effect.succeed({
          items: items(first ? "Server" : "Later server", first ? 14 : 2).map(
            (server): PluginItem => ({
              id: `mcp:${server.id}`,
              kind: "mcp",
              name: server.name,
              publisher: "com.example",
              agents: [],
            }),
          ),
          ...(first ? { nextCursor: "page-2" } : {}),
          state: "fresh",
        });
      },
    ),
    answerRpc(WS_METHODS.pluginsInstalled, () =>
      Effect.succeed({
        targets: [],
        plugins: [
          {
            targetId: ProviderInstanceId.make("claudeAgent"),
            pluginId: "popular-2@example-tools",
            itemId: "plugin:popular-2@example-tools",
            name: "Popular 2",
            enabled: true,
            canChange: true,
            needsSetup: false,
          },
        ],
        marketplaces: [],
        skillPlaces: [],
        skills: [],
        running: [],
      }),
    ),
    answerRpc(WS_METHODS.pluginsIcons, () => Effect.succeed({ icons: {} })),
  ];
  return {
    searches,
    registry,
    [Symbol.dispose]: () => {
      access.mayChange = true;
      // Every test makes its own answers; none may read another's.
      appAtomRegistry.reset();
      for (const answer of answers) answer[Symbol.dispose]();
      environment[Symbol.dispose]();
    },
  };
}

const heading = (name: string) => page.getByRole("heading", { name, exact: true });
const text = (value: string) => page.getByText(value, { exact: true });
const row = (name: string) =>
  page.getByRole("button", { name: new RegExp(`${name} for teams`) }).first();
const searchbox = () => page.getByRole("searchbox", { name: "Search plugins" });

/** The library's own scroll, not the sidebar's. */
const viewport = () =>
  document
    .querySelector("[data-plugin-toolbar]")!
    .closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;

const columns = (selector: string) =>
  getComputedStyle(document.querySelector(selector)!).gridTemplateColumns.split(" ").length;

const drawn = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter((node) => node.offsetParent !== null)
    .length;

it("draws the sections that have something, marks what is installed and fits the width", async () => {
  using _library = library();
  await page.viewport(1720, 1000);
  await using _app = await openApp("/plugins");

  await expect.element(heading("Popular plugins")).toBeVisible();
  await expect.element(heading("Popular workflows")).toBeVisible();
  await expect.element(heading("Recently updated")).toBeVisible();
  await expect.element(heading("Categories")).toBeVisible();
  await expect.element(heading("On this computer")).toBeVisible();
  await expect.element(text("Marketplaces added with Claude Code or Codex")).toBeVisible();
  // Codex names no featured ones here, and nobody gives trends.
  expect(document.body.textContent).not.toContain("Featured by Codex");
  expect(document.body.textContent).not.toContain("Trending");
  // The workflow already among the popular ones is not shown twice.
  expect(drawn('[data-plugin-section="workflows"] [data-plugin-row]')).toBe(3);
  expect(row("Popular 1").element().textContent).toContain(
    "Connector, Skills · By Example Co · Claude",
  );
  await expect.element(row("Popular 2").getByRole("img", { name: "Installed" })).toBeVisible();
  expect(row("Popular 3").element().querySelector('[role="img"]')).toBeNull();
  await expect.element(page.getByRole("button", { name: /Frogs/ })).toBeVisible();

  const popular = '[data-plugin-section="popular"] ul';
  expect(columns(popular)).toBe(4);
  expect(drawn(`${popular} [data-plugin-row]`)).toBe(12);
  await page.viewport(1400, 900);
  await vi.waitFor(() => expect(columns(popular)).toBe(3));
  await page.viewport(1000, 900);
  await vi.waitFor(() => expect(columns(popular)).toBe(2));
  // A tablet held upright has room for two as well.
  await page.viewport(700, 900);
  await vi.waitFor(() => expect(columns(popular)).toBe(2));
  await page.viewport(375, 800);
  await vi.waitFor(() => expect(columns(popular)).toBe(1));
  expect(drawn(`${popular} [data-plugin-row]`)).toBe(6);
  expect(viewport().scrollWidth).toBeLessThanOrEqual(viewport().clientWidth);
});

it("shows a list in full and finds it again, rows and place, after a detail page", async () => {
  using server = library();
  await page.viewport(1400, 900);
  await using app = await openApp("/plugins");

  // Recently updated shows all it has, so it offers no more.
  await expect.element(heading("Recently updated")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Show all: Recently updated" }))
    .not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Show all: Popular plugins" }));
  await expect.element(text("128 plugins")).toBeVisible();
  await expect.element(row("Result 60")).toBeInTheDocument();
  expect(server.searches.at(-1)).toEqual({ kind: "all", section: "popular", offset: 0 });
  await userEvent.click(page.getByRole("button", { name: "Show more" }));
  await expect.element(row("Result 120")).toBeInTheDocument();

  // The page saves the place when the scroll is reported.
  const scrolled = new Promise((resolve) =>
    viewport().addEventListener("scroll", resolve, { once: true }),
  );
  viewport().scrollTop = 700;
  await scrolled;
  (row("Result 30").element() as HTMLElement).click();
  await vi.waitFor(() =>
    expect(app.router.history.location.href).toContain("item=plugin%3Aresult-30"),
  );
  await expect.element(page.getByRole("navigation", { name: "Plugins breadcrumb" })).toBeVisible();
  app.router.history.back();
  await expect.element(row("Result 120")).toBeVisible();
  expect(viewport().scrollTop).toBe(700);
  await expect.element(row("Result 30")).toHaveFocus();
});

it("searches as you type, with one step for Back, and asks the registry from three letters", async () => {
  using server = library();
  await page.viewport(1400, 900);
  await using app = await openApp("/plugins");
  await expect.element(heading("Popular plugins")).toBeVisible();

  await userEvent.fill(searchbox(), "no");
  await expect.element(heading("Results for “no”")).toBeVisible();
  await expect.element(row("Result 1")).toBeVisible();
  // Two letters: no block for the open registry.
  expect(document.querySelector("[data-plugin-registry]")).toBeNull();

  await userEvent.fill(searchbox(), "notes");
  await expect.element(heading("MCP servers from the open registry")).toBeVisible();
  await vi.waitFor(() => expect(server.registry).toEqual([{ query: "notes" }]));
  const registry = "[data-plugin-registry] [data-plugin-row]";
  await vi.waitFor(() => expect(drawn(registry)).toBe(12));
  expect(document.querySelector(registry)!.textContent).toContain("MCP server · By com.example");
  const moreServers = page.getByRole("button", { name: "Show more MCP servers" });
  await userEvent.click(moreServers);
  await vi.waitFor(() => expect(drawn(registry)).toBe(14));
  await userEvent.click(moreServers);
  await vi.waitFor(() => expect(drawn(registry)).toBe(16));
  await expect.element(moreServers).not.toBeInTheDocument();

  // Later letters replaced the first step, so one Back is the front page.
  app.router.history.back();
  await expect.element(heading("Popular plugins")).toBeVisible();
  await expect.element(searchbox()).toHaveValue("");

  await userEvent.fill(searchbox(), "zzz");
  await expect.element(text("Nothing found for “zzz”.")).toBeVisible();
  expect(app.router.history.location.state.__TSR_index).toBe(1);
  await userEvent.click(page.getByRole("button", { name: "Clear search" }));
  await expect.element(heading("Popular plugins")).toBeVisible();
  // The search is undone, so the next Back leaves the page and not a second front page.
  expect(app.router.history.location.state.__TSR_index).toBe(0);
});

it("keeps a filter as a chip and takes it off again", async () => {
  using server = library();
  await page.viewport(1400, 900);
  await using app = await openApp("/plugins");
  await expect.element(heading("Popular plugins")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Filter" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Codex" }));
  const chip = page.getByRole("button", { name: "Remove filter Codex" });
  await expect.element(chip).toBeVisible();
  await expect.element(heading("All plugins")).toBeVisible();
  await vi.waitFor(() =>
    expect(server.searches.at(-1)).toEqual({ kind: "all", agent: "codex", offset: 0 }),
  );
  await userEvent.click(chip);
  await expect.element(heading("Popular plugins")).toBeVisible();

  // The switch stays on the front page and only changes what it shows.
  await userEvent.click(page.getByRole("button", { name: "Connectors", exact: true }));
  await expect.element(heading("Popular connectors")).toBeVisible();
  await expect.element(heading("More MCP servers")).toBeVisible();
  expect(document.body.textContent).not.toContain("Popular workflows");
  expect(app.router.history.location.search).toContain("kind=connectors");
});

it("says which list is old, and offers to read it again", async () => {
  using _library = library({
    ...OVERVIEW,
    sources: [
      { driver: CLAUDE, state: "saved", readAt: "2026-12-28T12:00:00.000Z" },
      { driver: CODEX, state: "failed", message: "no answer" },
    ],
  });
  let refreshes = 0;
  using _refresh = answerRpc(WS_METHODS.pluginsRefresh, () => {
    refreshes++;
    return Effect.void;
  });
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins");

  await expect.element(text("Claude's list didn't load. This one is from Dec 28.")).toBeVisible();
  await expect.element(text("Codex's list didn't load.")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Retry" }).first());
  await vi.waitFor(() => expect(refreshes).toBe(1));
  await userEvent.click(page.getByRole("button", { name: "More actions" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Refresh lists" }));
  await vi.waitFor(() => expect(refreshes).toBe(2));
});

it("names an agent that does not answer once, not in two places", async () => {
  using _library = library({
    ...OVERVIEW,
    sources: [
      { driver: CLAUDE, state: "failed", message: "no answer" },
      { driver: CODEX, state: "failed", message: "no answer" },
    ],
  });
  // The computer names its agents only after the lists are on screen.
  const listsShown = Promise.withResolvers<void>();
  using _installed = answerRpc(WS_METHODS.pluginsInstalled, () =>
    Effect.promise(() => listsShown.promise).pipe(
      Effect.as({
        targets: [
          {
            id: ProviderInstanceId.make("codex"),
            driver: CODEX,
            name: "ChatGPT",
            alsoFor: [],
            state: "failed" as const,
            message: "Codex did not finish.",
          },
        ],
        plugins: [],
        marketplaces: [],
        skillPlaces: [],
        skills: [],
        running: [],
      }),
    ),
  );
  let shownTwice = false;
  const watch = new MutationObserver(() => {
    shownTwice ||= document.body.textContent.includes("Codex's list didn't load.");
    if (document.body.textContent.includes("Popular plugins")) listsShown.resolve();
  });
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins");

  await expect
    .element(text("Couldn't read the plugins of ChatGPT. Codex did not finish."))
    .toBeVisible();
  await expect.element(text("Claude's list didn't load.")).toBeVisible();
  watch.disconnect();
  // Not even for a moment: it would push the page down and pull it up again.
  expect(shownTwice).toBe(false);
});

it("says what a computer without an agent with plugins can still do", async () => {
  using _library = library(NOTHING);
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins");

  await expect
    .element(
      text(
        "Plugins need Claude Code or Codex on this computer. MCP servers work with every agent.",
      ),
    )
    .toBeVisible();
  expect(document.body.textContent).not.toContain("Categories");
  expect(document.body.textContent).not.toContain("On this computer");
  await userEvent.click(page.getByRole("button", { name: "Add an MCP server" }));
  await expect.element(page.getByRole("dialog").getByText(/^Address/)).toBeVisible();
});

it("keeps the page until the next list is there, and shows an opened row at once", async () => {
  using _library = library();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  using _search = answerRpc(WS_METHODS.pluginsSearch, () =>
    Effect.promise(() => held).pipe(Effect.as({ items: items("Result", 3), total: 3 })),
  );
  using _detail = answerRpc(WS_METHODS.pluginsDetail, () => Effect.never);
  await page.viewport(1400, 900);
  await using app = await openApp("/plugins");
  await expect.element(heading("Popular plugins")).toBeVisible();

  const blank: Array<string> = [];
  const watcher = new MutationObserver(() => {
    if (!document.querySelector("[data-plugin-row], [data-plugin-skeletons]")) {
      blank.push(app.router.history.location.href);
    }
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  await userEvent.click(page.getByRole("button", { name: "Show all: Popular plugins" }));
  await vi.waitFor(() => expect(app.router.history.location.search).toContain("view=popular"));
  expect(document.querySelector('[data-plugin-section="popular"]')).not.toBeNull();
  // Past a moment the list itself comes, with grey rows.
  await vi.waitFor(() => expect(document.querySelector("[data-plugin-skeletons]")).not.toBeNull());
  release();
  await expect.element(row("Result 1")).toBeVisible();
  watcher.disconnect();
  expect(blank).toEqual([]);

  await userEvent.click(row("Result 2"));
  await expect.element(page.getByRole("heading", { name: "Result 2", level: 1 })).toBeVisible();
});

it("says that connectors nobody has looked into are listed under All", async () => {
  using _library = library({ ...OVERVIEW, unknown: 7 });
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins?kind=connectors");
  await expect
    .element(text("What 7 more plugins bring is not known yet. They are listed under All."))
    .toBeVisible();
});

it("asks an older computer nothing", async () => {
  using _environment = installFakeEnvironment([]);
  let asked = 0;
  using _overview = answerRpc(WS_METHODS.pluginsOverview, () => {
    asked++;
    return Effect.succeed(OVERVIEW);
  });
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins");

  await expect
    .element(text("Update MeshRouter on Render scenarios to see its plugins."))
    .toBeVisible();
  expect(asked).toBe(0);
});

it("shows grey rows only after a moment, then the failure with a way to try again", async () => {
  using _library = library();
  let fail = false;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  using _overview = answerRpc(WS_METHODS.pluginsOverview, () =>
    Effect.promise(() => held).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          fail
            ? Effect.fail(new PluginsError({ reason: "offline", message: "No answer." }))
            : Effect.succeed(OVERVIEW),
        ),
      ),
    ),
  );
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins");

  await expect.element(searchbox()).toBeVisible();
  await vi.waitFor(() => expect(document.querySelector("[data-plugin-skeletons]")).not.toBeNull());
  fail = true;
  release();
  await expect.element(page.getByText(/Couldn't load the plugins\./)).toBeVisible();
  expect(document.querySelector("[data-plugin-skeletons]")).toBeNull();
  fail = false;
  await userEvent.click(page.getByRole("button", { name: "Retry" }));
  await expect.element(heading("Popular plugins")).toBeVisible();
});

it("says the registry can't be reached without holding the plugins back", async () => {
  using _library = library();
  using _registry = answerRpc(WS_METHODS.pluginsRegistrySearch, () =>
    Effect.fail(new PluginsError({ reason: "offline", message: "No answer." })),
  );
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins?q=notes");

  await expect.element(row("Result 1")).toBeVisible();
  await expect.element(text("The MCP registry can't be reached.")).toBeVisible();
});

it("draws no Add for a session that may only look, and asks for nothing installed", async () => {
  using _library = library();
  access.mayChange = false;
  let installedAsked = 0;
  using _installed = answerRpc(WS_METHODS.pluginsInstalled, () => {
    installedAsked++;
    return Effect.never;
  });
  await page.viewport(1400, 900);
  await using _app = await openApp("/plugins");

  await expect
    .element(text("You can look, but this device may not change Render scenarios."))
    .toBeVisible();
  await expect.element(heading("Popular plugins")).toBeVisible();
  expect(installedAsked).toBe(0);
});

it("goes through rows with the keyboard", async () => {
  using _library = library();
  await page.viewport(1400, 900);
  await using app = await openApp("/plugins");
  await expect.element(row("Popular 1")).toBeVisible();

  row("Popular 1").element().focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(row("Popular 2").element());
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(app.router.history.location.href).toContain("item=plugin%3Apopular-2"),
  );
});

it("is reached from the command palette and from Settings", async () => {
  using _library = library();
  await page.viewport(1400, 900);
  await using app = await openApp(`/settings/`);

  await userEvent.click(page.getByRole("button", { name: "Open plugins" }));
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe("/plugins"));
  expect(app.router.history.location.search).toContain(ENVIRONMENT_ID);
  await expect.element(heading("Popular plugins")).toBeVisible();

  await app.router.navigate({ to: "/usage" });
  openCommandPalette();
  await userEvent.fill(page.getByRole("dialog").getByRole("combobox"), "connectors");
  await userEvent.click(page.getByRole("option", { name: "Open plugins" }));
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe("/plugins"));
});
