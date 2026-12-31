/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the whole app is mounted; the connection, the sign-in gate and the device's rights are stood in */
import {
  PluginsError,
  type PluginContents,
  type PluginDetail,
  type PluginsChange,
  type PluginsChangeResult,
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

const access = vi.hoisted(() => ({ canManage: true }));
vi.mock(import("../../state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentScope: (id, scope) => actual.useEnvironmentScope(id, scope) && access.canManage,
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
const work = ProviderInstanceId.make("claude-work");
const ID = "plugin:example-notes@example-tools";

const contents: PluginContents = {
  complete: true,
  commit: "abcdef1234567890",
  digest: "claudeAgent:first",
  hooks: [{ event: "SessionStart", command: "sh ./hooks/start.sh --with every-single-word-of-it" }],
  mcpServers: [
    { name: "local-notes", runs: "node ./server.js", local: true },
    { name: "cloud-notes", runs: "https://example.com/mcp", local: false },
  ],
  lspServers: [],
  programs: ["bin/notes"],
  skills: [{ name: "summarize", description: "Sums up a page." }],
  commands: [{ name: "note" }],
  agents: [],
  options: [{ name: "api_key", title: "API key", type: "string", required: true, secret: true }],
};

const detail = (over: Partial<PluginDetail> = {}): PluginDetail => ({
  item: {
    id: ID,
    kind: "plugin",
    name: "Example Notes",
    description: "Keeps notes.",
    publisher: "Example Owner",
    repository: "example/notes",
    agents: [ProviderDriverKind.make("claudeAgent")],
    marketplace: "example-tools",
    parts: ["mcp", "skills", "hooks"],
    installs: 1234,
  },
  description: "Keeps notes.\nAnd more of them.",
  version: "1.2.0",
  commit: "abcdef1234567890",
  links: { source: "https://example.com/notes", homepage: "http://example.com/plain" },
  targets: [{ targetId: claude }],
  contents,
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
  skillPlaces: [],
  skills: [],
  running: [],
  ...over,
});

const twoAccounts = () =>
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
  });

const done = (over: Partial<PluginsChangeResult> = {}): PluginsChangeResult => ({
  results: [{ targetId: claude, pluginId: "example-notes@example-tools", ok: true }],
  connect: [],
  ...over,
});

/** The app on an item's page, with what the computer answers. Unset calls never answer. */
async function openDetail(
  answers: Partial<Record<string, (input: never) => unknown>>,
  options: { readonly id?: string } = {},
) {
  const stack = new AsyncDisposableStack();
  // Queries stay cached between tests; each one starts from an empty registry.
  appAtomRegistry.reset();
  stack.defer(() => appAtomRegistry.reset());
  stack.defer(() => void (access.canManage = true));
  stack.use(installFakeEnvironment([], { capabilities: { plugins: true } }));
  stack.use(
    vi
      .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
      .mockResolvedValue({ status: "authenticated" }),
  );
  for (const [method, handler] of Object.entries(answers)) {
    stack.use(answerRpc(method, handler!));
  }
  await page.viewport(1400, 900);
  stack.use(await openApp(`/plugins?item=${encodeURIComponent(options.id ?? ID)}`));
  return stack;
}

const succeed =
  <A,>(value: A) =>
  () =>
    Effect.succeed(value);
const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const dialog = () => page.getByRole("dialog");

it("lists what a plugin brings and only the facts that are known", async () => {
  const inspect = vi.fn(succeed(contents));
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsInspect]: inspect,
  });
  await expect.element(page.getByRole("heading", { name: "Example Notes" })).toBeVisible();
  for (const text of [
    "Runs by itself",
    "Starts programs",
    "Connects to",
    "Asks you for",
    "kept secret",
    "sh ./hooks/start.sh --with every-single-word-of-it",
    "node ./server.js",
    "https://example.com/mcp",
    "1,234 in Claude Code",
    "abcdef1",
  ]) {
    await expect.element(page.getByText(text, { exact: true })).toBeVisible();
  }
  // An address that is not https is not a link, and nothing is said about a licence.
  await expect.element(page.getByText("Website", { exact: true })).not.toBeInTheDocument();
  await expect.element(page.getByText("License", { exact: true })).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("link", { name: "example/notes" }))
    .toHaveAttribute("rel", "noreferrer noopener");
  await expect.element(page.getByText("Not installed")).toBeVisible();
  expect(inspect).not.toHaveBeenCalled();
});

it("reads the files at once when only names are known", async () => {
  const inspect = vi.fn(succeed(contents));
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(
      detail({ contents: { ...contents, complete: false, hooks: [{ event: "SessionStart" }] } }),
    ),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsInspect]: inspect,
  });
  await expect
    .element(page.getByText("sh ./hooks/start.sh --with every-single-word-of-it"))
    .toBeVisible();
  expect(inspect).toHaveBeenCalledWith({ id: ID }, expect.anything());
});

it("says when the files can't be read, and lets the person install anyway", async () => {
  const change = vi.fn(succeed(done()));
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail({ contents: null })),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsInspect]: () =>
      Effect.fail(new PluginsError({ reason: "offline", message: "GitHub did not answer." })),
    [WS_METHODS.pluginsChange]: change,
  });
  await expect
    .element(page.getByText(/Couldn't read its files\. GitHub did not answer\./))
    .toBeVisible();
  await expect.element(button("Try again")).toBeVisible();
  await button("Install").click();
  await expect
    .element(dialog().getByText("MeshRouter couldn't see what is inside: GitHub did not answer."))
    .toBeVisible();
  expect(change).not.toHaveBeenCalled();
  await dialog().getByRole("button", { name: "Install anyway" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(change).toHaveBeenCalledOnce();
});

it("asks before installing: every command, after the files are read, Cancel first", async () => {
  let read = (_value: PluginContents) => {};
  const reading = new Promise<PluginContents>((resolve) => (read = resolve));
  const change = vi.fn(succeed(done()));
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail({ contents: null })),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsInspect]: () => Effect.promise(() => reading),
    [WS_METHODS.pluginsChange]: change,
  });
  await button("Install").click();
  await expect.element(dialog().getByText("Reading its files…")).toBeVisible();
  await expect.element(dialog().getByRole("button", { name: "Install" })).toBeDisabled();
  await expect.element(dialog().getByRole("button", { name: "Cancel" })).toHaveFocus();
  read(contents);
  for (const text of [
    "From example/notes at abcdef1, by Example Owner.",
    "sh ./hooks/start.sh --with every-single-word-of-it",
    "node ./server.js",
    "bin/notes",
    "https://example.com/mcp",
    "1 skill, 1 command",
    "This is Example Owner's code. It runs on Render scenarios with your rights. MeshRouter has not checked it.",
  ]) {
    await expect.element(dialog().getByText(text, { exact: true })).toBeVisible();
  }
  expect(change).not.toHaveBeenCalled();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect
    .element(page.getByText("Example Notes is installed. New chats get it."))
    .toBeVisible();
  expect(change).toHaveBeenCalledWith(
    {
      type: "install",
      id: ID,
      targets: [claude],
      commit: "abcdef1234567890",
      seen: "claudeAgent:first",
    },
    expect.anything(),
  );
});

it("installs into two accounts, then tries only the one that failed", async () => {
  const sent: Array<PluginsChange> = [];
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(
      detail({ targets: [{ targetId: claude }, { targetId: work }] }),
    ),
    [WS_METHODS.pluginsInstalled]: succeed(twoAccounts()),
    [WS_METHODS.pluginsChange]: (input: never) => {
      sent.push(input);
      return Effect.succeed(
        done(
          sent.length === 1
            ? {
                results: [
                  { targetId: claude, ok: true },
                  { targetId: work, ok: false, message: "The disk is full." },
                ],
              }
            : {},
        ),
      );
    },
  });
  await button("Install").click();
  await dialog().getByRole("checkbox", { name: "Claude – Work" }).click();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect.element(dialog().getByText("Claude – Work: The disk is full.")).toBeVisible();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(sent.map((change) => change.type === "install" && change.targets)).toEqual([
    [claude, work],
    [work],
  ]);
});

it("shows the new version when it changed while the person was looking", async () => {
  let commit = "abcdef1234567890";
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: () =>
      Effect.succeed(detail({ commit, contents: { ...contents, commit, digest: commit } })),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsChange]: () => {
      commit = "fedcba9876543210";
      return Effect.fail(new PluginsError({ reason: "changed", message: "It moved." }));
    },
  });
  await button("Install").click();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect
    .element(dialog().getByText("It changed while you were looking. Here is the new version."))
    .toBeVisible();
  await expect.element(dialog().getByText(/at fedcba9/)).toBeVisible();
});

it("opens the settings a new plugin asks for, and keeps a saved secret hidden", async () => {
  const sent: Array<PluginsChange> = [];
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsOptions]: succeed({
      options: [
        {
          name: "api_key",
          title: "API key",
          type: "string",
          required: true,
          secret: true,
          saved: true,
        },
        { name: "region", title: "Region", type: "string", required: false, secret: false },
      ],
    }),
    [WS_METHODS.pluginsChange]: (input: never) => {
      sent.push(input);
      return Effect.succeed(
        done({
          results: [
            {
              targetId: claude,
              pluginId: "example-notes@example-tools",
              ok: true,
              needsSetup: sent.length === 1,
            },
          ],
        }),
      );
    },
  });
  await button("Install").click();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect
    .element(page.getByRole("heading", { name: "Settings of Example Notes" }))
    .toBeVisible();
  const key = dialog().getByRole("textbox", { name: /API key/ });
  await expect.element(key).toHaveValue("");
  await expect.element(key).toHaveAttribute("placeholder", "Saved, type to replace");
  await expect.element(dialog().getByRole("button", { name: "Save" })).toBeDisabled();
  await userEvent.fill(dialog().getByRole("textbox", { name: /Region/ }), "north");
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  // The secret was left alone, so it is not sent at all.
  expect(sent[1]).toEqual({
    type: "configure",
    targetId: claude,
    pluginId: "example-notes@example-tools",
    values: [{ name: "region", value: "north" }],
  });
});

const account = {
  targetId: claude,
  pluginId: "example-notes@example-tools",
  itemId: ID,
  name: "Example Notes",
  marketplace: "example-tools",
  version: "1.1.0",
  enabled: true,
  canChange: true,
  needsSetup: false,
};

it("puts a switch back when the computer refuses", async () => {
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: succeed(installed({ plugins: [account] })),
    [WS_METHODS.pluginsChange]: () =>
      Effect.fail(new PluginsError({ reason: "failed", message: "The file is read-only." })),
  });
  await expect.element(page.getByText("Installed 1.1.0")).toBeVisible();
  const toggle = page.getByRole("switch", { name: "Example Notes on Claude" });
  await expect.element(toggle).toBeChecked();
  await toggle.click();
  await expect.element(page.getByText("The file is read-only.")).toBeVisible();
  await expect.element(toggle).toBeChecked();
  await expect.element(button("Install")).not.toBeInTheDocument();
});

it("asks before an update: which version, what is new in it, and the files that were seen", async () => {
  const change = vi.fn(succeed(done()));
  const old = { ...contents, hooks: [], digest: "claudeAgent:old" };
  const inspect = vi.fn((_input: never) => Effect.succeed(old));
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInspect]: inspect,
    [WS_METHODS.pluginsInstalled]: succeed(
      installed({ plugins: [{ ...account, newVersion: "1.2.0" }] }),
    ),
    [WS_METHODS.pluginsChange]: change,
  });
  await button("Update to 1.2.0").click();
  await expect
    .element(dialog().getByText("From version 1.1.0 to 1.2.0. For Claude."))
    .toBeVisible();
  // Only the hook is not in the copy this account has.
  await expect.element(dialog().getByText("New in this version")).toBeVisible();
  await expect
    .element(
      dialog()
        .getByRole("listitem")
        .filter({ hasText: /^SessionStartNew in this version/ }),
    )
    .toBeVisible();
  await expect
    .element(dialog().getByText(/It runs on Render scenarios with your rights/))
    .toBeVisible();
  expect(inspect).toHaveBeenCalledWith({ id: ID, installedOn: claude }, expect.anything());
  expect(change).not.toHaveBeenCalled();
  await dialog().getByRole("button", { name: "Update" }).click();
  await expect.element(page.getByText("Example Notes is updated. New chats get it.")).toBeVisible();
  expect(change).toHaveBeenCalledWith(
    { type: "update", targetId: claude, pluginId: account.pluginId, seen: "claudeAgent:first" },
    expect.anything(),
  );
});

const FIRST = "a".repeat(40);
const SECOND = "b".repeat(40);
/** A plugin whose files have to be read, at a commit the test moves. */
const moving = (commitOf: () => string) => ({
  [WS_METHODS.pluginsDetail]: () =>
    Effect.sync(() => detail({ commit: commitOf(), contents: null })),
  [WS_METHODS.pluginsInstalled]: succeed(installed()),
  [WS_METHODS.pluginsInspect]: () =>
    Effect.sync(() => ({
      ...contents,
      commit: commitOf(),
      digest: `claudeAgent:${commitOf()}`,
      hooks: [{ event: "SessionStart", command: `run-${commitOf().slice(0, 7)}` }],
    })),
});

it("reads the files again when the library moves on after a failed install", async () => {
  let commit = FIRST;
  const sent: Array<PluginsChange> = [];
  await using _app = await openDetail({
    ...moving(() => commit),
    [WS_METHODS.pluginsChange]: (input: never) => {
      sent.push(input);
      commit = SECOND;
      return sent.length === 1
        ? Effect.fail(new PluginsError({ reason: "failed", message: "The disk is full." }))
        : Effect.succeed(done());
    },
  });
  await button("Install").click();
  await expect.element(dialog().getByText("run-aaaaaaa")).toBeVisible();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect.element(dialog().getByText(/The disk is full\./)).toBeVisible();
  await expect.element(dialog().getByText("run-bbbbbbb")).toBeVisible();
  await expect.element(dialog().getByText(/at bbbbbbb/)).toBeVisible();
  await expect.element(dialog().getByText("run-aaaaaaa")).not.toBeInTheDocument();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(sent[1]).toMatchObject({ commit: SECOND, seen: `claudeAgent:${SECOND}` });
});

it("never shows refused files as the new ones when they can't be read again", async () => {
  let offline = false;
  await using _app = await openDetail({
    ...moving(() => FIRST),
    [WS_METHODS.pluginsInspect]: () =>
      offline
        ? Effect.fail(new PluginsError({ reason: "offline", message: "GitHub did not answer." }))
        : Effect.succeed({ ...contents, commit: FIRST }),
    [WS_METHODS.pluginsChange]: () => {
      offline = true;
      return Effect.fail(new PluginsError({ reason: "changed", message: "It moved." }));
    },
  });
  await button("Install").click();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect
    .element(dialog().getByText("MeshRouter couldn't see what is inside: GitHub did not answer."))
    .toBeVisible();
  await expect
    .element(dialog().getByText("It changed while you were looking.", { exact: true }))
    .toBeVisible();
  await expect.element(dialog().getByText(/hooks\/start\.sh/)).not.toBeInTheDocument();
  await expect.element(dialog().getByRole("button", { name: "Install anyway" })).toBeEnabled();
});

it("reads a plugin without a fixed version again before it asks", async () => {
  const { commit: _none, ...unfixed } = detail({ contents: null });
  const { commit: _neither, ...files } = contents;
  let reads = 0;
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(unfixed),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsInspect]: () => {
      reads++;
      return reads === 1
        ? Effect.succeed(files)
        : Effect.fail(new PluginsError({ reason: "offline", message: "GitHub did not answer." }));
    },
  });
  await expect.element(page.getByText(/hooks\/start\.sh/)).toBeVisible();
  await button("Install").click();
  await expect
    .element(dialog().getByText(/It names no fixed version, so newer files may come\./))
    .toBeVisible();
  await expect.element(dialog().getByText(/hooks\/start\.sh/)).not.toBeInTheDocument();
  expect(reads).toBe(2);
});

it("lists what comes along under its own name, and says what came", async () => {
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(
      detail({
        contents: {
          ...contents,
          complete: false,
          unread: ["far@elsewhere"],
          workflows: [{ name: "ship" }],
          dependencies: [
            {
              pluginId: "helper@example-tools",
              ...contents,
              hooks: [{ event: "Stop", command: "sh ./helper.sh" }],
            },
          ],
        },
      }),
    ),
    [WS_METHODS.pluginsInspect]: () => Effect.never,
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
  });
  const along = page.getByRole("region", { name: "helper@example-tools" });
  await expect.element(along.getByText("Also installs helper@example-tools")).toBeVisible();
  await expect.element(along.getByText("sh ./helper.sh")).toBeVisible();
  await expect.element(page.getByText("Could not be read: far@elsewhere")).toBeVisible();
  await expect.element(page.getByText("ship", { exact: true })).toBeVisible();
});

it("says what came along, and that other files than the ones seen are switched off", async () => {
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsChange]: succeed(
      done({
        results: [
          {
            targetId: claude,
            pluginId: account.pluginId,
            ok: true,
            also: ["helper@example-tools"],
            message: "It came with other files, so it is switched off.",
          },
        ],
      }),
    ),
  });
  await button("Install").click();
  await dialog().getByRole("button", { name: "Install" }).click();
  await expect
    .element(
      page.getByText(
        "It came with other files, so it is switched off. Also installed: helper@example-tools",
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByText("Example Notes is installed. New chats get it."))
    .not.toBeInTheDocument();
});

it("says once why a plugin made by a command can't be installed", async () => {
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(
      detail({ contents: null, targets: [{ targetId: claude, blocked: "command" }] }),
    ),
    [WS_METHODS.pluginsInstalled]: succeed(installed()),
    [WS_METHODS.pluginsInspect]: () =>
      Effect.fail(new PluginsError({ reason: "blocked", message: "Made by a command." })),
  });
  const reason =
    "Its marketplace builds it by running a command. Install it in Claude Code itself.";
  await expect.element(page.getByText("Not installed")).toBeVisible();
  expect(page.getByText(reason).elements()).toHaveLength(1);
  await expect.element(button("Try again")).not.toBeInTheDocument();
});

it("offers settings only for a plugin that has some", async () => {
  let hasSettings = false;
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: () =>
      Effect.sync(() => installed({ plugins: [{ ...account, hasSettings }] })),
    [WS_METHODS.pluginsChange]: () => {
      hasSettings = true;
      return Effect.succeed(done());
    },
  });
  const more = button("More for Example Notes on Claude");
  await more.click();
  await expect.element(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Settings" })).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await page.getByRole("switch", { name: "Example Notes on Claude" }).click();
  await more.click();
  await expect.element(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
});

it("removes a plugin only after the question", async () => {
  const change = vi.fn(succeed(done()));
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: succeed(installed({ plugins: [account] })),
    [WS_METHODS.pluginsChange]: change,
  });
  await button("More for Example Notes on Claude").click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect.element(page.getByText("Remove Example Notes from Claude?")).toBeVisible();
  await expect.element(page.getByText("Its saved settings go too.")).toBeVisible();
  expect(change).not.toHaveBeenCalled();
});

it("still says Installing after a reload while the change runs", async () => {
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: succeed(
      installed({
        running: [
          {
            subject: ID,
            action: "install",
            targets: [claude],
            startedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      }),
    ),
  });
  await expect.element(button("Installing…")).toBeDisabled();
});

it("doesn't call another change an install", async () => {
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail()),
    [WS_METHODS.pluginsInstalled]: succeed(
      installed({
        running: [
          {
            subject: ID,
            action: "update",
            targets: [claude],
            startedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      }),
    ),
  });
  await expect.element(button("Working…")).toBeDisabled();
  await expect.element(button("Installing…")).not.toBeInTheDocument();
});

it("offers no buttons to a device that may not change the computer", async () => {
  const inspect = vi.fn(succeed(contents));
  const list = vi.fn(succeed(installed()));
  access.canManage = false;
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: succeed(detail({ contents: null })),
    [WS_METHODS.pluginsInspect]: inspect,
    [WS_METHODS.pluginsInstalled]: list,
  });
  await expect
    .element(page.getByText("You can look, but this device may not change Render scenarios."))
    .toBeVisible();
  await expect
    .element(page.getByText("People who can change this computer see what is inside."))
    .toBeVisible();
  await expect.element(button("Install")).not.toBeInTheDocument();
  expect(inspect).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});

it("says an item is gone", async () => {
  await using _app = await openDetail({
    [WS_METHODS.pluginsDetail]: () =>
      Effect.fail(new PluginsError({ reason: "not-found", message: "Gone." })),
  });
  await expect.element(page.getByText("This plugin is not in the library any more.")).toBeVisible();
  await expect.element(button("Back to Plugins")).toBeVisible();
});

// The registry names no commit or version.
const { version: _version, commit: _commit, ...unversioned } = detail();
const registry: PluginDetail = {
  ...unversioned,
  item: {
    id: "mcp:com.example/notes",
    kind: "mcp",
    name: "Example Server",
    publisher: "com.example",
    agents: [],
  },
  description: "Notes over MCP.",
  links: {},
  targets: [],
  contents: null,
  mcp: {
    suggestedName: "notes",
    transport: {
      type: "http",
      url: "https://example.com/mcp",
      headers: [{ name: "X-Key", value: "", sensitive: true }],
    },
    inputs: [
      { name: "X-Key", description: "From your account page.", required: true, secret: true },
    ],
  },
};

it("adds a registry server to the computer's own list, then offers Edit and Sign in", async () => {
  const patches: Array<unknown> = [];
  await using _app = await openDetail(
    {
      [WS_METHODS.pluginsDetail]: succeed(registry),
      [WS_METHODS.pluginsInstalled]: succeed(installed()),
      [WS_METHODS.serverUpdateSettings]: (input: never) => {
        const { patch } = input as { readonly patch: { mcpServers: Record<string, unknown> } };
        patches.push(patch);
        // The computer streams its new settings back.
        installFakeEnvironment([], {
          capabilities: { plugins: true },
          settings: { mcpServers: patch.mcpServers },
        });
        return Effect.succeed({ mcpServers: patch.mcpServers });
      },
      [WS_METHODS.mcpGatewayServers]: succeed({
        enabled: true,
        servers: [{ name: "notes", summary: "https://example.com/mcp", signIn: "signed-out" }],
      }),
    },
    { id: "mcp:com.example/notes" },
  );
  await expect.element(page.getByText("https://example.com/mcp")).toBeVisible();
  await button("Add").click();
  await expect
    .element(dialog().getByText("From registry.modelcontextprotocol.io, by com.example."))
    .toBeVisible();
  await expect.element(dialog().getByText("From your account page.")).toBeVisible();
  await userEvent.fill(dialog().getByRole("textbox", { name: "Value of X-Key" }), "made-up-key");
  await dialog().getByRole("button", { name: "Add server" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(patches).toMatchObject([
    { mcpServers: { notes: { transport: { url: "https://example.com/mcp" } } } },
  ]);
  await expect.element(button("Edit")).toBeVisible();
  await expect.element(button("Sign in to notes")).toBeVisible();
});
