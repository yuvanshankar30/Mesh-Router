/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the whole app is mounted; only the connection, the sign-in gate are stood in */
import {
  PluginsError,
  type PluginsChange,
  type PluginsInstalled,
} from "@meshrouter/contracts/plugins";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { WS_METHODS } from "@meshrouter/contracts/rpc";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { answerRpc, installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

vi.mock("~/environments/primary/auth", { spy: true });

vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const claude = ProviderInstanceId.make("claudeAgent");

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
  skillPlaces: [
    { id: "claude", name: "Claude", path: "~/.claude/skills" },
    { id: "shared", name: "Codex, OpenCode", path: "~/.agents/skills" },
  ],
  skills: [],
  running: [],
  ...over,
});

/** A saved server whose key the computer holds and never sends. */
const saved = {
  mcpServers: {
    yards: {
      transport: {
        type: "http",
        url: "https://example.com/mcp",
        headers: [{ name: "X-Key", value: "", sensitive: true, valueRedacted: true }],
      },
    },
  },
};

async function openInstalled(answers: Partial<Record<string, (input: never) => unknown>> = {}) {
  const stack = new AsyncDisposableStack();
  // Queries stay cached between tests; each one starts from an empty registry.
  appAtomRegistry.reset();
  stack.defer(() => appAtomRegistry.reset());
  stack.use(installFakeEnvironment([], { capabilities: { plugins: true }, settings: saved }));
  stack.use(
    vi
      .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
      .mockResolvedValue({ status: "authenticated" }),
  );
  const patches: Array<{ readonly mcpServers: Record<string, unknown> }> = [];
  const all: Partial<Record<string, (input: never) => unknown>> = {
    [WS_METHODS.pluginsInstalled]: () => Effect.succeed(installed()),
    [WS_METHODS.toolsAgentMcpServers]: () => Effect.succeed({ servers: [] }),
    [WS_METHODS.mcpGatewayServers]: () => Effect.succeed({ enabled: true, servers: [] }),
    // A new address signs out of the old one first.
    [WS_METHODS.mcpGatewaySignOut]: () => Effect.succeed({}),
    [WS_METHODS.serverUpdateSettings]: (input: never) => {
      const { patch } = input as { readonly patch: (typeof patches)[number] };
      patches.push(patch);
      return Effect.succeed({ mcpServers: patch.mcpServers });
    },
    ...answers,
  };
  for (const [method, handler] of Object.entries(all)) stack.use(answerRpc(method, handler!));
  await page.viewport(1400, 900);
  const screen = stack.use(await openApp("/plugins?view=installed"));
  return Object.assign(stack, { router: screen.router, patches });
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const dialog = () => page.getByRole("dialog");
const field = (name: string | RegExp) => dialog().getByRole("textbox", { name });
async function add(item: string) {
  await button("Add").click();
  await page.getByRole("menuitem", { name: item }).click();
}

it("adds an MCP server by command, saying that it starts a program", async () => {
  await using app = await openInstalled();
  await add("MCP server by command");
  await expect
    .element(
      dialog().getByText(
        "This starts a program on Render scenarios. It is not checked by MeshRouter.",
      ),
    )
    .toBeVisible();
  await dialog().getByRole("button", { name: "Add server" }).click();
  await expect.element(dialog().getByText(/Use lowercase letters/)).toBeVisible();
  expect(app.patches).toEqual([]);
  await userEvent.fill(field(/^Name/), "notes");
  await userEvent.fill(field(/^Command/), "npx");
  await dialog().getByRole("button", { name: "Add argument" }).click();
  await userEvent.fill(field("Argument 1"), "example-notes");
  await dialog().getByRole("button", { name: "Add server" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(app.patches).toMatchObject([
    {
      mcpServers: {
        notes: { transport: { type: "stdio", command: "npx", args: ["example-notes"] } },
      },
    },
  ]);
});

it("adds an MCP server by address", async () => {
  await using app = await openInstalled();
  await add("MCP server by address");
  await userEvent.fill(field(/^Name/), "notes");
  await userEvent.fill(field(/^Address/), "https://example.com/notes");
  await dialog().getByRole("button", { name: "Add server" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(app.patches).toMatchObject([
    { mcpServers: { notes: { transport: { type: "http", url: "https://example.com/notes" } } } },
  ]);
});

it("edits a server without ever showing or sending its saved key", async () => {
  await using app = await openInstalled();
  await button("More for yards").click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const key = field("Value of X-Key");
  await expect.element(key).toHaveValue("");
  await expect.element(key).toHaveAttribute("placeholder", "Saved, type to replace");
  await userEvent.fill(field(/^Address/), "https://example.com/other");
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(app.patches).toMatchObject([
    {
      mcpServers: {
        yards: {
          transport: { headers: [{ name: "X-Key", value: "", valueRedacted: true }] },
        },
      },
    },
  ]);
});

it("adds a marketplace and goes to its list", async () => {
  const sent: Array<PluginsChange> = [];
  await using app = await openInstalled({
    [WS_METHODS.pluginsChange]: (input: never) => {
      sent.push(input);
      return Effect.succeed({ name: "example-tools", results: [{ ok: true }], connect: [] });
    },
  });
  await add("Plugin marketplace");
  await expect
    .element(dialog().getByText("This only adds its list. Nothing is installed."))
    .toBeVisible();
  await userEvent.fill(field("Marketplace"), "example/tools");
  await dialog().getByRole("button", { name: "Add", exact: true }).click();
  await expect.element(page.getByText("Added example-tools.")).toBeVisible();
  expect(sent).toEqual([{ type: "marketplace.add", source: "example/tools", targets: [claude] }]);
  await vi.waitFor(() =>
    expect(app.router.state.location.search).toMatchObject({ marketplace: "example-tools" }),
  );
});

it("says why a marketplace was not added", async () => {
  await using _app = await openInstalled({
    [WS_METHODS.pluginsChange]: () =>
      Effect.fail(new PluginsError({ reason: "invalid", message: "No marketplace there." })),
  });
  await add("Plugin marketplace");
  await userEvent.fill(field("Marketplace"), "example/none");
  await dialog().getByRole("button", { name: "Add", exact: true }).click();
  await expect
    .element(dialog().getByText("That can't be used. No marketplace there."))
    .toBeVisible();
});

it("says how many plugins go when a marketplace is removed", async () => {
  const change = vi.fn(() => Effect.succeed({ results: [], connect: [] }));
  const plugin = (name: string) => ({
    targetId: claude,
    pluginId: `${name}@example-tools`,
    name,
    marketplace: "example-tools",
    enabled: true,
    canChange: true,
    needsSetup: false,
  });
  await using _app = await openInstalled({
    [WS_METHODS.pluginsInstalled]: () =>
      Effect.succeed(
        installed({
          plugins: [plugin("alpha"), plugin("beta")],
          marketplaces: [
            {
              name: "example-tools",
              source: "example/tools",
              local: false,
              targets: [claude],
              count: 5,
              canRemove: true,
            },
          ],
        }),
      ),
    [WS_METHODS.pluginsChange]: change,
  });
  await add("Plugin marketplace");
  await dialog().getByRole("button", { name: "Remove example-tools" }).click();
  await expect.element(page.getByText("Remove example-tools?")).toBeVisible();
  await expect
    .element(
      page.getByText(
        "This also removes the 2 plugins you installed from it, with their saved settings and keys.",
      ),
    )
    .toBeVisible();
  expect(change).not.toHaveBeenCalled();
});

it("checks a skill folder, then adds it where the name is free", async () => {
  const sent: Array<PluginsChange> = [];
  const check = vi.fn(() =>
    Effect.succeed({
      name: "summarize",
      description: "Sums up a page.",
      files: 4,
      programs: ["run.sh"],
      taken: ["claude"],
    }),
  );
  await using _app = await openInstalled({
    [WS_METHODS.pluginsSkillCheck]: check,
    [WS_METHODS.pluginsChange]: (input: never) => {
      sent.push(input);
      return Effect.succeed({ name: "summarize", results: [{ ok: true }], connect: [] });
    },
  });
  await add("Skill from a folder");
  await userEvent.fill(field("Folder on Render scenarios"), "~/skills/summarize");
  await dialog().getByRole("button", { name: "Check" }).click();
  await expect.element(dialog().getByText("4 files, 1 script: run.sh")).toBeVisible();
  await expect.element(dialog().getByText("already there")).toBeVisible();
  await expect.element(dialog().getByRole("checkbox", { name: /Claude/ })).toBeDisabled();
  await dialog().getByRole("button", { name: "Add", exact: true }).click();
  await expect.element(page.getByText("Added summarize.")).toBeVisible();
  expect(check).toHaveBeenCalledWith({ path: "~/skills/summarize" }, expect.anything());
  expect(sent).toEqual([{ type: "skill.add", path: "~/skills/summarize", places: ["shared"] }]);
});

it("checks a folder on Enter", async () => {
  const check = vi.fn(() =>
    Effect.succeed({ name: "a", description: "", files: 1, programs: [], taken: [] }),
  );
  await using _app = await openInstalled({ [WS_METHODS.pluginsSkillCheck]: check });
  await add("Skill from a folder");
  await userEvent.fill(field("Folder on Render scenarios"), "~/skills/a");
  await userEvent.keyboard("{Enter}");
  await expect.element(dialog().getByText("1 file")).toBeVisible();
  expect(check).toHaveBeenCalledOnce();
});

it("goes to the connectors to find an MCP server", async () => {
  await using app = await openInstalled();
  await add("Find an MCP server");
  await vi.waitFor(() =>
    expect(app.router.state.location.search).toMatchObject({ kind: "connectors" }),
  );
  await expect.element(page.getByRole("searchbox", { name: "Search plugins" })).toHaveFocus();
});
