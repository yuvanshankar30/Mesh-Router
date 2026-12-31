/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the whole app is mounted; the connection, the sign-in gate, the device's rights and the library's front page are stood in */
import {
  PluginsError,
  type InstalledPlugin,
  type PluginsChange,
  type PluginsInstalled,
} from "@meshrouter/contracts/plugins";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { WS_METHODS } from "@meshrouter/contracts/rpc";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { answerRpc, installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import type { PluginsPageProps } from "./pluginsSearch";

vi.mock("~/environments/primary/auth", { spy: true });

const access = vi.hoisted(() => ({ canManage: true }));
vi.mock(import("../../state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentScope: (id, scope) => actual.useEnvironmentScope(id, scope) && access.canManage,
  };
});

// The front page belongs to the library; here it holds only what is under test.
vi.mock("./PluginLibrary", async () => {
  const { YourPluginsSection } = await import("./YourPlugins");
  return {
    usePluginListTitle: () => null,
    PluginLibrary: (props: PluginsPageProps) => (
      <div className="@container px-8 py-6">
        <YourPluginsSection {...props} kind="all" />
      </div>
    ),
  };
});

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const claude = ProviderInstanceId.make("claudeAgent");

const plugin = (name: string, over: Partial<InstalledPlugin> = {}): InstalledPlugin => ({
  targetId: claude,
  pluginId: `${name.toLowerCase()}@example-tools`,
  itemId: `plugin:${name.toLowerCase()}@example-tools`,
  name,
  marketplace: "example-tools",
  enabled: true,
  canChange: true,
  needsSetup: false,
  ...over,
});

const installed = (over: Partial<PluginsInstalled> = {}): PluginsInstalled => ({
  targets: [
    {
      id: claude,
      driver: ProviderDriverKind.make("claudeAgent"),
      name: "Claude",
      alsoFor: [],
      state: "ready",
    },
  ],
  plugins: [],
  marketplaces: [],
  skillPlaces: [{ id: "shared", name: "Codex, OpenCode", path: "~/.agents/skills" }],
  skills: [],
  running: [],
  ...over,
});

const settings = {
  mcpServers: { yards: { transport: { type: "http", url: "https://example.com/mcp" } } },
};

async function openPlugins(
  path: string,
  answers: Partial<Record<string, (input: never) => unknown>>,
  options: { readonly width?: number } = {},
) {
  const stack = new AsyncDisposableStack();
  // Queries stay cached between tests; each one starts from an empty registry.
  appAtomRegistry.reset();
  stack.defer(() => appAtomRegistry.reset());
  stack.defer(() => void (access.canManage = true));
  stack.use(
    installFakeEnvironment([], {
      capabilities: { plugins: true, agentMcpServerUpdates: true },
      settings,
    }),
  );
  stack.use(
    vi
      .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
      .mockResolvedValue({ status: "authenticated" }),
  );
  const all: Partial<Record<string, (input: never) => unknown>> = {
    [WS_METHODS.toolsAgentMcpServers]: () => Effect.succeed({ servers: [] }),
    [WS_METHODS.mcpGatewayServers]: () =>
      Effect.succeed({
        enabled: true,
        servers: [{ name: "yards", summary: "https://example.com/mcp", signIn: "signed-out" }],
      }),
    ...answers,
  };
  for (const [method, handler] of Object.entries(all)) stack.use(answerRpc(method, handler!));
  await page.viewport(options.width ?? 1400, 900);
  const screen = stack.use(await openApp(path));
  return Object.assign(stack, { router: screen.router });
}

const succeed =
  <A,>(value: A) =>
  () =>
    Effect.succeed(value);
const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

const many = installed({
  plugins: [
    ...["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota"].map((name) =>
      plugin(name),
    ),
    plugin("Kappa", { needsSetup: true }),
  ],
});

it("lists what needs something first and names the rest in one line", async () => {
  await using _app = await openPlugins("/plugins", {
    [WS_METHODS.pluginsInstalled]: succeed(many),
  });
  await expect.element(button("Sign in to yards")).toBeVisible();
  await expect.element(button("Set up")).toBeVisible();
  const rows = page.getByRole("region", { name: "Your plugins" }).getByRole("listitem");
  await vi.waitFor(() =>
    expect(
      rows
        .elements()
        .slice(0, 3)
        .map((row) => row.textContent?.match(/yards|Kappa|Alpha/)?.[0]),
    ).toEqual(["yards", "Kappa", "Alpha"]),
  );
  // Eight of the eleven are rows; the other three are named.
  await expect.element(button("Iota, Theta, and Zeta")).toBeVisible();

  // One column shows four rows, and counts what the line does not name.
  await page.viewport(375, 800);
  await expect.element(button("Delta, Epsilon, Eta and 4 more")).toBeVisible();
});

it("holds the place of the rows it waits for, in every column", async () => {
  let answer = (_value: PluginsInstalled) => {};
  const waiting = new Promise<PluginsInstalled>((resolve) => (answer = resolve));
  await using _app = await openPlugins("/plugins", {
    [WS_METHODS.pluginsInstalled]: () => Effect.promise(() => waiting),
  });
  const section = () =>
    document.querySelector<HTMLElement>('section[aria-labelledby="your-plugins"]')!;
  await vi.waitFor(() =>
    expect(section().querySelector("[data-your-plugins-loading]")).not.toBeNull(),
  );
  const grid = () => section().querySelector<HTMLElement>("[data-your-plugins-loading], ul")!;
  const before = grid().getBoundingClientRect();
  answer(
    installed({
      plugins: ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta"].map((name) =>
        plugin(name),
      ),
    }),
  );
  await expect.element(page.getByText("Alpha", { exact: true })).toBeVisible();
  const after = grid().getBoundingClientRect();
  expect([after.top, after.height]).toEqual([before.top, before.height]);
});

it("says on the front page too which account could not be read, and has it read again", async () => {
  // Like the computer: the same answer until it is told to read the lists again.
  let answer = installed({
    targets: [{ ...installed().targets[0]!, state: "failed", message: "It did not answer." }],
  });
  let finish = () => {};
  let asked = 0;
  await using _app = await openPlugins("/plugins", {
    [WS_METHODS.pluginsInstalled]: () => Effect.sync(() => answer),
    [WS_METHODS.pluginsRefresh]: () => {
      asked++;
      return Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            finish = () => {
              answer = installed({ plugins: [plugin("Alpha")] });
              resolve();
            };
          }),
      );
    },
  });
  await expect
    .element(page.getByText("Couldn't read the plugins of Claude. It did not answer."))
    .toBeVisible();
  await button("Try again").click();
  await expect.element(button("Refreshing…")).toBeDisabled();
  expect(asked).toBe(1);
  finish();
  await expect.element(page.getByText("Alpha", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/Couldn't read the plugins/)).not.toBeInTheDocument();
});

it("asks before it updates from a row", async () => {
  const sent: Array<PluginsChange> = [];
  const files = { complete: true, hooks: [], mcpServers: [], lspServers: [], programs: [] };
  const contents = { ...files, skills: [], commands: [], agents: [], options: [] };
  await using _app = await openPlugins("/plugins", {
    [WS_METHODS.pluginsInstalled]: succeed(
      installed({ plugins: [plugin("Alpha", { version: "1.0.0", newVersion: "2.0.0" })] }),
    ),
    [WS_METHODS.pluginsDetail]: succeed({
      item: { id: "plugin:alpha@example-tools", kind: "plugin", name: "Alpha", agents: [] },
      commit: "a".repeat(40),
      links: {},
      targets: [{ targetId: claude }],
      contents: { ...contents, commit: "a".repeat(40), digest: "claudeAgent:new" },
    }),
    [WS_METHODS.pluginsInspect]: succeed(contents),
    [WS_METHODS.pluginsChange]: (input: never) => {
      sent.push(input);
      return Effect.succeed({ results: [{ targetId: claude, ok: true }], connect: [] });
    },
  });
  await button("Update Alpha").click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("From version 1.0.0 to 2.0.0. For Claude.")).toBeVisible();
  expect(sent).toEqual([]);
  await dialog.getByRole("button", { name: "Update" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent).toEqual([
    {
      type: "update",
      targetId: claude,
      pluginId: "alpha@example-tools",
      seen: "claudeAgent:new",
    },
  ]);
});

it("changes what it shows without a step for Back", async () => {
  await using app = await openPlugins("/plugins", {
    [WS_METHODS.pluginsInstalled]: succeed(many),
  });
  await button("Show all").click();
  await button("Connectors").click();
  await button("Skills").click();
  await vi.waitFor(() =>
    expect(app.router.state.location.search).toMatchObject({ kind: "skills" }),
  );
  app.router.history.back();
  await expect.element(button("Set up")).toBeVisible();
  expect(app.router.state.location.search).not.toHaveProperty("view", "installed");
});

it("lists servers found in the agents, to take over or switch off", async () => {
  const patches: Array<unknown> = [];
  await using _app = await openPlugins("/plugins?view=installed", {
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.toolsAgentMcpServers]: succeed({
      servers: [
        {
          name: "gravel",
          sources: [{ driver: "codex", scope: "user" }],
          transport: { type: "http", url: "https://example.com/gravel", headers: [] },
        },
      ],
    }),
    [WS_METHODS.serverUpdateSettings]: (input: never) => {
      patches.push((input as { readonly patch: unknown }).patch);
      return Effect.succeed({});
    },
  });
  await expect.element(page.getByRole("region", { name: "Found in your agents" })).toBeVisible();
  await button("More for gravel").click();
  await page.getByRole("menuitem", { name: "Turn off" }).click();
  await vi.waitFor(() =>
    expect(patches).toEqual([{ setAgentMcpServerOff: { name: "gravel", off: true } }]),
  );
  await button("More for gravel").click();
  await page.getByRole("menuitem", { name: "Use for every agent" }).click();
  await expect
    .element(page.getByRole("dialog").getByRole("textbox", { name: /^Name/ }))
    .toHaveValue("gravel");
});

it("goes to the full list from Show all", async () => {
  await using app = await openPlugins("/plugins", {
    [WS_METHODS.pluginsInstalled]: succeed(many),
  });
  await button("Show all").click();
  await expect.element(page.getByRole("heading", { name: "Your plugins", level: 1 })).toBeVisible();
  expect(app.router.state.location.search).toMatchObject({ view: "installed" });
});

it("says when nothing is added, with the way to add", async () => {
  await using _app = await openPlugins("/plugins?view=installed&kind=skills", {
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
  });
  await expect.element(page.getByText(/Nothing added yet\./)).toBeVisible();
  // The second Add is the one inside that sentence.
  await button("Add").nth(1).click();
  await expect.element(page.getByRole("menuitem", { name: "Skill from a folder" })).toBeVisible();
});

it("says when the list can't be loaded, and tries again", async () => {
  let fail = true;
  await using _app = await openPlugins("/plugins?view=installed", {
    [WS_METHODS.pluginsInstalled]: () =>
      fail
        ? Effect.fail(new PluginsError({ reason: "failed", message: "Claude did not answer." }))
        : Effect.succeed(installed({ plugins: [plugin("Alpha")] })),
    [WS_METHODS.pluginsRefresh]: succeed(undefined),
  });
  await expect
    .element(page.getByText("Couldn't load what is on Render scenarios. Claude did not answer."))
    .toBeVisible();
  // The list may be asked for twice while the app starts, so it works from the press on.
  document.addEventListener("click", () => (fail = false), { capture: true, once: true });
  await button("Try again").click();
  await expect.element(page.getByText("Alpha", { exact: true })).toBeVisible();
});

it("switches a skill off in the computer's settings and puts the switch back on refusal", async () => {
  const patches: Array<unknown> = [];
  await using _app = await openPlugins("/plugins?view=installed", {
    [WS_METHODS.pluginsInstalled]: succeed(
      installed({
        skills: [{ name: "summarize", places: ["shared"], addedHere: false }],
      }),
    ),
    [WS_METHODS.serverUpdateSettings]: (input: never) => {
      patches.push((input as { readonly patch: unknown }).patch);
      return Effect.fail(new PluginsError({ reason: "failed", message: "Settings are locked." }));
    },
  });
  await expect.element(page.getByText("Skill · Codex, OpenCode")).toBeVisible();
  // It was not added here, so there is nothing to remove.
  await expect.element(button("More for summarize")).not.toBeInTheDocument();
  const toggle = page.getByRole("switch", { name: "summarize" });
  await toggle.click();
  await expect.element(page.getByText("Setting not saved")).toBeVisible();
  await expect.element(toggle).toBeChecked();
  expect(patches).toEqual([{ disabledSkills: ["summarize"] }]);
});

it("names the plugins that stay when one that uses them is removed", async () => {
  await using _app = await openPlugins("/plugins?view=installed", {
    [WS_METHODS.pluginsInstalled]: succeed(
      installed({ plugins: [plugin("Alpha", { uses: ["Beta", "Gamma"] }), plugin("Beta")] }),
    ),
  });
  const stays = page.getByRole("alertdialog").getByText(/stay installed/);
  await button(/^More for Alpha/).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect.element(stays).toMatchTextContent("Plugins it uses stay installed: Beta, Gamma.");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();

  await button(/^More for Beta/).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect.element(page.getByRole("alertdialog")).toBeVisible();
  expect(stays.query()).toBeNull();
});

it("opens one line per account for a plugin in several", async () => {
  const sent: Array<PluginsChange> = [];
  const work = ProviderInstanceId.make("claude-work");
  await using _app = await openPlugins("/plugins?view=installed", {
    [WS_METHODS.pluginsInstalled]: succeed(
      installed({
        targets: [
          ...installed().targets,
          {
            id: work,
            driver: ProviderDriverKind.make("claudeAgent"),
            name: "Claude – Work",
            alsoFor: [],
            state: "ready",
          },
        ],
        plugins: [plugin("Alpha"), plugin("Alpha", { targetId: work, enabled: false })],
      }),
    ),
    [WS_METHODS.pluginsChange]: (input: never) => {
      sent.push(input);
      return Effect.succeed({ results: [{ targetId: work, ok: true }], connect: [] });
    },
  });
  await button("2 accounts").click();
  await page.getByRole("switch", { name: "Alpha on Claude – Work" }).click();
  await expect.element(page.getByRole("switch", { name: "Alpha on Claude – Work" })).toBeChecked();
  expect(sent).toEqual([{ type: "enable", targetId: work, pluginId: "alpha@example-tools" }]);
});

it("keeps saying a change runs until the computer says it ended", async () => {
  let running = true;
  await using _app = await openPlugins("/plugins?view=installed", {
    [WS_METHODS.pluginsInstalled]: () =>
      Effect.succeed(
        installed({
          plugins: [plugin("Alpha")],
          running: running
            ? [
                {
                  subject: "alpha@example-tools",
                  action: "update",
                  targets: [claude],
                  startedAt: "2026-01-01T00:00:00.000Z",
                },
              ]
            : [],
        }),
      ),
  });
  await expect.element(page.getByText("1 change is still running.")).toBeVisible();
  await expect.element(page.getByText(/Working…/)).toBeVisible();
  running = false;
  // Asked again by itself.
  await expect
    .element(page.getByText("1 change is still running."), { timeout: 8000 })
    .not.toBeInTheDocument();
});

it("offers nothing to a device that may not change the computer", async () => {
  const list = vi.fn(succeed(installed()));
  access.canManage = false;
  await using _app = await openPlugins("/plugins?view=installed", {
    [WS_METHODS.pluginsInstalled]: list,
  });
  await expect
    .element(
      page.getByText(
        "This device may not change Render scenarios, so it can't list what is installed.",
      ),
    )
    .toBeVisible();
  await expect.element(button("Add")).not.toBeInTheDocument();
  expect(list).not.toHaveBeenCalled();
});
