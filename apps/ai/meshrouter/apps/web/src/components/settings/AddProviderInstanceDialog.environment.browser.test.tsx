import type { AcpRegistrySearchAgent } from "@meshrouter/contracts/acpRegistry";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import * as Cause from "effect/Cause";
import * as Atom from "effect/reactivity/Atom";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, render } from "../../../test/render";

const actions = vi.hoisted(() => ({
  toast: vi.fn(),
  onOpenChange: vi.fn(),
  confirm: vi.fn(async (_question: string) => true),
  canManageProviders: true,
}));
const settingsHooks = vi.hoisted(() => ({
  read: vi.fn(() => ({ providerInstances: {} })),
  mutate: vi.fn(),
  useMutation: vi.fn(),
}));
/** Set by the account tests, which run the real sign-in step on reported providers. */
const accounts = vi.hoisted(() => ({
  on: false,
  environments: [] as unknown[],
  providers: null as unknown,
  config: null as unknown,
  auth: null as unknown,
  command: vi.fn(),
}));
const preparedAgent = vi.hoisted((): AcpRegistrySearchAgent => ({
  id: "kilo",
  name: "Kilo Code",
  version: "4.2.0",
  description: "Kilo ACP agent",
  authors: ["Kilo"],
  license: "Apache-2.0",
  website: null,
  repository: null,
  icon: "https://cdn.agentclientprotocol.com/registry/v1/latest/kilo.svg",
  distribution: "binary",
  integrity: "sha256",
}));

vi.mock(import("@meshrouter/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  squashAtomCommandFailure: () => new Error("The settings update failed."),
}));
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: settingsHooks.read as never,
  usePersistEnvironmentProviderInstanceMutation: settingsHooks.useMutation as never,
}));
vi.mock(import("../../state/session"), async (original) => {
  const hasScope = (environmentId: EnvironmentId, scope: string) =>
    environmentId === "remote-device" && scope === "providers:manage" && actions.canManageProviders;
  return {
    ...(await original()),
    useEnvironmentScope: hasScope as never,
    readEnvironmentScope: hasScope as never,
  };
});
vi.mock(import("../../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: (() => ({ dialogs: { confirm: actions.confirm } })) as never,
}));
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return { ...actual, toastManager: { ...actual.toastManager, add: actions.toast } };
});
vi.mock(import("./AcpRegistrySearchStep"), async (original) => ({
  ...(await original()),
  AcpRegistrySearchStep: ((props: {
    onPrepared: (agent: AcpRegistrySearchAgent) => void;
    onManualConfiguration: () => void;
    onLocalConfiguration: () => void;
  }) => (
    <div>
      <button type="button" onClick={() => props.onPrepared(preparedAgent)}>
        Use Kilo Code
      </button>
      <button type="button" onClick={props.onManualConfiguration}>
        Enter registry agent
      </button>
      <button type="button" onClick={props.onLocalConfiguration}>
        Use local command
      </button>
    </div>
  )) as never,
}));
vi.mock(import("./ProviderWizardAuthenticationStep"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    ProviderWizardAuthenticationStep: (
      props: Parameters<typeof actual.ProviderWizardAuthenticationStep>[0],
    ) =>
      accounts.on ? (
        <actual.ProviderWizardAuthenticationStep {...props} />
      ) : (
        <section aria-label="Sign-in step">
          {props.environmentId}/{props.instanceId}
          <button type="button" onClick={props.onFinish}>
            Finish sign-in
          </button>
        </section>
      ),
  };
});
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    providersIgnoringCheckedAtAtom: ((id: EnvironmentId) =>
      accounts.on ? accounts.providers : actual.providersIgnoringCheckedAtAtom(id)) as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: ((id: EnvironmentId) =>
        accounts.on
          ? accounts.providers
          : actual.serverEnvironment.providersValueAtom(id)) as never,
      configValueAtom: ((id: EnvironmentId) =>
        accounts.on ? accounts.config : actual.serverEnvironment.configValueAtom(id)) as never,
      providerAuthState: ((target: never) =>
        accounts.on ? null : actual.serverEnvironment.providerAuthState(target)) as never,
    },
  };
});
vi.mock(import("../../state/query"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentQuery: ((...args: Parameters<typeof actual.useEnvironmentQuery>) =>
      accounts.on
        ? { data: accounts.auth, error: null, isPending: false, refresh: () => {} }
        : actual.useEnvironmentQuery(...args)) as never,
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAtomCommand: ((...args: Parameters<typeof actual.useAtomCommand>) =>
      accounts.on ? accounts.command : actual.useAtomCommand(...args)) as never,
  };
});
vi.mock(import("../../state/environments"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironments: (() =>
      accounts.on ? { environments: accounts.environments } : actual.useEnvironments()) as never,
    usePrimaryEnvironmentId: () =>
      accounts.on && accounts.environments.length > 0
        ? EnvironmentId.make("primary")
        : actual.usePrimaryEnvironmentId(),
  };
});

import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";
import { ManageAccountDialog } from "./ManageAccountDialog";
import { SettingsPage } from "./SettingsPage";

const remoteEnvironmentId = EnvironmentId.make("remote-device");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const dialog = () => (
  <AddProviderInstanceDialog
    open
    environmentId={remoteEnvironmentId}
    environmentLabel="Remote device"
    onOpenChange={actions.onOpenChange}
  />
);
function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  expect(found, `button ${label}`).toBeDefined();
  return found!;
}
const click = (label: string) => act(async () => button(label).click());
const input = (selector: string) => {
  const found = document.querySelector<HTMLInputElement>(selector);
  expect(found, selector).not.toBeNull();
  return found!;
};
async function type(selector: string, value: string) {
  await userEvent.fill(input(selector), value);
  await act(async () => input(selector).blur());
}
const choose = (provider: string) =>
  act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="radio"]')]
      .find((tile) => tile.textContent?.startsWith(provider))!
      .click(),
  );
const signInStep = () => document.querySelector('[aria-label="Sign-in step"]');

function setup() {
  accounts.on = false;
  accounts.environments = [];
  actions.canManageProviders = true;
  actions.toast.mockReset();
  actions.onOpenChange.mockReset();
  settingsHooks.read.mockReset().mockReturnValue({ providerInstances: {} });
  settingsHooks.mutate.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
  settingsHooks.useMutation.mockReset().mockReturnValue(settingsHooks.mutate);
}

describe("AddProviderInstanceDialog environment routing", () => {
  it("keeps Next off until a provider is chosen", async () => {
    setup();
    await using _screen = await render(dialog());
    expect(button("Next").disabled).toBe(true);
    await choose("Codex");
    expect(button("Next").disabled).toBe(false);
  });

  it("keeps the current step's name visible on a narrow screen", async () => {
    setup();
    await page.viewport(390, 844);
    try {
      await using _screen = await render(dialog());
      const current = document.querySelector<HTMLElement>('[aria-current="step"]');
      expect(current).not.toBeNull();
      const label = current!.lastElementChild;
      expect(label?.textContent).toBe("Provider");
      expect(getComputedStyle(label!).display).not.toBe("none");
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it("chooses an unused identity for another account without replacing configured instances", async () => {
    setup();
    settingsHooks.read.mockReturnValue({
      providerInstances: { codex_2: { driver: "codex", enabled: false } },
    });
    await using _screen = await render(dialog());
    await choose("Codex");
    await click("Next");
    await click("Add provider");
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "codex_3",
      instance: {
        driver: "codex",
        enabled: true,
        displayName: "Codex 3",
        config: { setupMode: "existing" },
      },
    });
  });

  // regression: #2813 the wizard advanced past an invalid instance id
  it("opens Advanced on an invalid ID, then keeps a failed save open with its reason", async () => {
    setup();
    settingsHooks.mutate.mockResolvedValueOnce({ _tag: "Failure" });
    await using _screen = await render(dialog());
    await choose("Claude");
    await click("Next");
    await click("Advanced");
    await type("#add-provider-instance-id", "1 bad id");
    await click("Advanced");
    await click("Add provider");
    expect(settingsHooks.mutate).not.toHaveBeenCalled();
    expect(button("Advanced").getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(input("#add-provider-instance-id"));

    await type("#add-provider-instance-id", "claude_work");
    await userEvent.fill(input("#add-provider-claudeAgent-binaryPath"), "/opt/claude");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("The settings update failed."),
    );
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "claude_work",
      instance: {
        driver: "claudeAgent",
        enabled: true,
        displayName: "Claude 2",
        config: { binaryPath: "/opt/claude" },
      },
    });
    expect(actions.onOpenChange).not.toHaveBeenCalled();
    expect(actions.toast).not.toHaveBeenCalled();

    await click("Back");
    await click("Next");
    expect(input("#add-provider-instance-id").value).toBe("claude_work");
  });

  it("awaits an atomic create before closing and retains prepared ACP metadata", async () => {
    setup();
    const mutation = deferred<{ readonly _tag: "Success"; readonly value: unknown }>();
    settingsHooks.mutate.mockReturnValueOnce(mutation.promise);
    await using _screen = await render(dialog());
    await click("Use Kilo Code");

    expect(document.body.textContent).toContain("Version 4.2.0");
    await click("Add provider");
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "acpRegistry_kilo_code",
      instance: {
        driver: ProviderDriverKind.make("acpRegistry"),
        enabled: true,
        displayName: "Kilo Code",
        config: {
          agentId: "kilo",
          distribution: "auto",
          registryIconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/kilo.svg",
        },
      },
    });
    expect(signInStep()).toBeNull();

    await act(async () => mutation.resolve({ _tag: "Success", value: {} }));
    expect(actions.onOpenChange).not.toHaveBeenCalled();
    expect(signInStep()?.textContent).toContain("remote-device/acpRegistry_kilo_code");
    expect(settingsHooks.mutate).toHaveBeenCalledTimes(1);
    await click("Finish sign-in");
    expect(actions.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("creates a local command in the selected environment without a sign-in step", async () => {
    setup();
    await using _screen = await render(dialog());
    await click("Use local command");
    await type("#add-provider-label", "Deepseek Harness");
    await click("Add provider");
    expect(document.body.textContent).toContain("Enter the command that starts the agent.");
    expect(settingsHooks.mutate).not.toHaveBeenCalled();

    await type("#add-provider-command-commandPath", "dsh");
    const commandArgs = ["--profile", "acp", " literal $(value) ; ", ""];
    for (const [index, argument] of commandArgs.entries()) {
      await click("Add argument");
      if (argument) await type(`input[aria-label="Argument ${index + 1}"]`, argument);
    }
    await click("Advanced");
    await click("Add variable");
    await type('input[aria-label="Environment variable name 1"]', "DSH_PROFILE");
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Mark environment variable DSH_PROFILE as sensitive"]',
        )!
        .click(),
    );
    await type('input[aria-label="Environment variable value 1"]', "work");
    await click("Add provider");

    expect(settingsHooks.useMutation).toHaveBeenCalledWith(remoteEnvironmentId);
    expect(settingsHooks.mutate).toHaveBeenCalledWith({
      operation: "create",
      instanceId: "acpRegistry_deepseek_harness",
      instance: {
        driver: "acpRegistry",
        enabled: true,
        displayName: "Deepseek Harness",
        config: { source: "local", commandPath: "dsh", commandArgs },
        environment: [
          expect.objectContaining({ name: "DSH_PROFILE", value: "work", sensitive: false }),
        ],
      },
    });
    expect(actions.onOpenChange).toHaveBeenCalledWith(false);
    expect(actions.toast).toHaveBeenCalledWith({
      type: "success",
      title: "Deepseek Harness added",
    });
    expect(signInStep()).toBeNull();
  });
});

const snapshot = (
  instanceId: string,
  driver: string,
  patch: Record<string, unknown> = {},
): ServerProvider =>
  ({
    instanceId,
    driver,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...patch,
  }) as unknown as ServerProvider;

const signedOut = { auth: { status: "unauthenticated" }, setup: { canAuthenticate: true } };

function setupAccounts({
  providers,
  accountFolders = true,
  auth = { phase: "idle", methods: [{ id: "login", name: "Sign in" }] },
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly accountFolders?: boolean;
  readonly auth?: Record<string, unknown>;
}) {
  // Claude and Codex have their first account before the settings name it, the others don't.
  // A "_2" is what the dialog is about to add, so only its report is here yet.
  setup();
  accounts.on = true;
  settingsHooks.read.mockReturnValue({
    providerInstances: Object.fromEntries(
      providers
        .filter(({ instanceId }) => !/^(claudeAgent|codex)$|_2$/.test(instanceId))
        .map(({ instanceId, driver }) => [instanceId, { driver }]),
    ),
  });
  accounts.providers = Atom.make(providers);
  accounts.config = Atom.make({
    environment: { capabilities: { providerAccountFolders: accountFolders } },
  });
  accounts.auth = {
    flowId: null,
    authorizationUrl: null,
    interaction: null,
    message: null,
    ...auth,
  };
  accounts.command.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
}

const queryButton = (label: string) =>
  [...document.querySelectorAll("button")].find((element) => element.textContent?.trim() === label);
const tile = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((element) =>
    element.textContent?.startsWith(name),
  )!;
const text = () => document.body.textContent ?? "";
async function add(name: string) {
  await act(async () => tile(name).click());
  await click("Next");
  await click("Add provider");
}

function setupApiAccount() {
  const instanceId = ProviderInstanceId.make("api-example");
  const account = {
    driver: "pi",
    displayName: "Example",
    accentColor: "#ff5555",
    enabled: true,
    apiProvider: { id: "custom-openai", baseUrl: "https://example.com/v1" },
    config: { customModels: [{ slug: "example", name: "Example" }] },
    environment: [{ name: "MESHROUTER_API_KEY", value: "", sensitive: true, valueRedacted: true }],
  };
  setupAccounts({
    providers: [
      snapshot(instanceId, account.driver, {
        apiProvider: { id: account.apiProvider.id, name: "OpenAI-compatible" },
      }),
    ],
  });
  accounts.config = Atom.make({ environment: { capabilities: { apiAccountsOnPi: true } } });
  settingsHooks.read.mockReturnValue({ providerInstances: { [instanceId]: account } });
  return instanceId;
}

it("keeps the open account when the primary computer connects and discards a key for a reverted address", async () => {
  setupApiAccount();
  const remote = {
    environmentId: remoteEnvironmentId,
    label: "Remote device",
    connection: { phase: "connected" },
    serverConfig: {},
  };
  accounts.environments = [remote];
  await page.viewport(390, 844);
  try {
    await using screen = await render(<SettingsPage />);
    await page.getByRole("button", { name: "Manage Example" }).click();
    const form = document.querySelector<HTMLFormElement>('form:has(input[type="url"])')!;
    // Rounding can add one pixel with other fonts.
    expect(form.scrollWidth).toBeLessThanOrEqual(form.clientWidth + 1);
    expect(form.querySelector('[data-provider-accent-color="#ff5555"]')).not.toBeNull();
    const address = page.getByRole("textbox", { name: "Address", exact: true });
    await address.fill("https://other.example.com/v1");
    await page.getByRole("textbox", { name: "New API key" }).fill("draft");
    accounts.environments = [remote, { ...remote, environmentId: "primary", label: "Primary" }];
    await screen.rerender(<SettingsPage />);
    await expect.element(address).toHaveValue("https://other.example.com/v1");
    await address.fill("https://example.com/v1");
    await userEvent.keyboard("{Enter}");
    expect(accounts.command).not.toHaveBeenCalled();
    expect(settingsHooks.mutate).not.toHaveBeenCalled();
    expect(button("Save").disabled).toBe(true);
  } finally {
    await page.viewport(1280, 800);
  }
});

it("does not check an address on Enter without permission to manage accounts", async () => {
  const instanceId = setupApiAccount();
  actions.canManageProviders = false;
  await using _screen = await render(
    <ManageAccountDialog
      environmentId={remoteEnvironmentId}
      environmentLabel="Remote device"
      instanceId={instanceId}
      onClose={actions.onOpenChange}
    />,
  );
  await page
    .getByRole("textbox", { name: "Address", exact: true })
    .fill("https://other.example.com/v1");
  await page.getByRole("textbox", { name: "New API key" }).fill("draft");
  await userEvent.keyboard("{Enter}");
  expect(accounts.command).not.toHaveBeenCalled();
  expect(settingsHooks.mutate).not.toHaveBeenCalled();
});

it("says why an account cannot start, in the list and in its window", async () => {
  const message = "Codex app-server provider probe failed: exited with code 1.";
  setupAccounts({ providers: [snapshot("codex", "codex", { status: "error", message })] });
  accounts.environments = [
    {
      environmentId: remoteEnvironmentId,
      label: "Remote device",
      connection: { phase: "connected" },
      serverConfig: {},
    },
  ];
  await using _screen = await render(<SettingsPage />);
  await expect.element(page.getByText(message)).toBeVisible();
  await page
    .getByRole("button", { name: /^Manage / })
    .first()
    .click();
  await expect.element(page.getByRole("dialog").getByText(message)).toBeVisible();
});

it("keeps an unsaved account name when returning from sign-in", async () => {
  setupAccounts({ providers: [snapshot("codex", "codex", signedOut)] });
  await using _screen = await render(
    <ManageAccountDialog
      environmentId={remoteEnvironmentId}
      environmentLabel="Remote device"
      instanceId={ProviderInstanceId.make("codex")}
      onClose={actions.onOpenChange}
    />,
  );
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("Work");
  await page.getByRole("button", { name: "Sign-in", exact: true }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect.element(name).toHaveValue("Work");
  expect(settingsHooks.mutate).not.toHaveBeenCalled();
  expect(actions.onOpenChange).not.toHaveBeenCalled();
});

describe("ManageAccountDialog", () => {
  const work = ProviderInstanceId.make("codex_work");
  const saved = { driver: "codex", displayName: "Work", enabled: true };
  const showSettings = (providerInstances: Record<string, unknown>) =>
    settingsHooks.read.mockReturnValue({
      providerInstances,
      textGenerationModelSelection: { instanceId: "claudeAgent", model: "any" },
    } as never);
  const manage = (instanceId: ProviderInstanceId = work) => (
    <ManageAccountDialog
      environmentId={remoteEnvironmentId}
      environmentLabel="Remote device"
      instanceId={instanceId}
      onClose={actions.onOpenChange}
    />
  );
  const setupWork = () => {
    setupAccounts({ providers: [snapshot("codex", "codex"), snapshot(work, "codex")] });
    actions.confirm.mockReset().mockResolvedValue(true);
    showSettings({ [work]: saved });
  };
  /** A server that has published the change and has not answered the request yet. */
  const holdAnswer = () => {
    const answer = Promise.withResolvers<unknown>();
    settingsHooks.mutate.mockReset().mockReturnValue(answer.promise);
    return answer;
  };

  it("saves only what was changed here, over a change made on another device", async () => {
    setupWork();
    await using screen = await render(manage());
    showSettings({ [work]: { ...saved, displayName: "Renamed elsewhere", enabled: false } });
    await screen.rerender(manage());
    await expect
      .element(page.getByRole("textbox", { name: "Name" }))
      .toHaveValue("Renamed elsewhere");
    expect(button("Save").disabled).toBe(true);
    await page.getByRole("switch").click();
    await click("Save");
    expect(settingsHooks.mutate.mock.calls[0]?.[0]).toEqual({
      operation: "upsert",
      instanceId: work,
      instance: { driver: "codex", displayName: "Renamed elsewhere", enabled: true },
    });
    expect(actions.onOpenChange).toHaveBeenCalled();
  });

  it("keeps an API account's name and switch from another device too", async () => {
    const instanceId = setupApiAccount();
    const account = (settingsHooks.read() as { providerInstances: Record<string, object> })
      .providerInstances[instanceId]!;
    await using screen = await render(manage(instanceId));
    showSettings({
      [instanceId]: { ...account, displayName: "Renamed elsewhere", enabled: false },
    });
    await screen.rerender(manage(instanceId));
    expect(button("Save").disabled).toBe(true);
    await page.getByRole("switch").click();
    await click("Save");
    expect(settingsHooks.mutate.mock.calls[0]?.[0]).toMatchObject({
      instance: { displayName: "Renamed elsewhere", enabled: true, accentColor: "#ff5555" },
    });
  });

  it("turns the built-in account off and removes an added one, once confirmed", async () => {
    setupWork();
    actions.confirm.mockResolvedValueOnce(false);
    await using screen = await render(manage());
    await click("Remove account");
    expect(actions.confirm.mock.calls[0]?.[0]).toContain("Remove Work?");
    expect(settingsHooks.mutate).not.toHaveBeenCalled();
    await click("Remove account");
    expect(settingsHooks.mutate.mock.calls[0]?.[0]).toEqual({
      operation: "remove",
      instanceId: work,
    });
    settingsHooks.mutate.mockClear();
    await screen.rerender(<div key="codex">{manage(ProviderInstanceId.make("codex"))}</div>);
    await click("Remove account");
    expect(settingsHooks.mutate.mock.calls[0]?.[0]).toMatchObject({
      operation: "upsert",
      instanceId: "codex",
      instance: { enabled: false },
    });
  });

  it.each(["agent", "API"])("keeps the %s form on screen while the account goes", async (kind) => {
    const instanceId = kind === "API" ? setupApiAccount() : work;
    if (kind === "agent") setupWork();
    const before = settingsHooks.read();
    const answer = holdAnswer();
    await using screen = await render(manage(instanceId));
    await click("Remove account");
    showSettings({});
    accounts.providers = Atom.make([]);
    await screen.rerender(manage(instanceId));
    expect(text()).not.toContain("no longer");
    expect(button("Remove account").disabled).toBe(true);
    // The server refused after all.
    settingsHooks.read.mockReturnValue(before);
    await act(async () => answer.resolve({ _tag: "Failure", cause: Cause.fail("refused") }));
    expect(text()).toContain("The settings update failed.");
    expect(button("Remove account").disabled).toBe(false);
    expect(actions.onOpenChange).not.toHaveBeenCalled();
  });
});

describe("AddProviderInstanceDialog accounts", () => {
  it("says on a tile how many accounts there are and that another can be added", async () => {
    setupAccounts({
      providers: [
        snapshot("claudeAgent", "claudeAgent"),
        snapshot("githubCopilot", "githubCopilot"),
      ],
    });
    await using _screen = await render(dialog());
    expect(tile("Claude").textContent).toContain("1 account · add another");
    expect(tile("GitHub Copilot").textContent).toContain("Added");
    expect(tile("GitHub Copilot").textContent).not.toContain("add another");
    expect(tile("Grok Build").textContent).toBe("Grok Build");
  });

  it("names a second account, says what it shares and opens its sign-in", async () => {
    setupAccounts({
      providers: [
        snapshot("claudeAgent", "claudeAgent"),
        snapshot("claudeAgent_2", "claudeAgent", signedOut),
      ],
    });
    await using _screen = await render(dialog());
    await act(async () => tile("Claude").click());
    await click("Next");
    expect(document.querySelector<HTMLInputElement>("#add-provider-label")!.value).toBe("Claude 2");
    expect(text()).toContain("Gets its own sign-in. Skills, commands, agents and CLAUDE.md");
    await click("Add provider");
    expect(text()).toContain("Sign in to Claude 2");
    expect(button("Sign in")).toBeDefined();
    expect(button("Skip for now")).toBeDefined();
    expect(actions.onOpenChange).not.toHaveBeenCalled();
  });

  it("does not open a second Claude's sign-in on a server that shares its folder", async () => {
    setupAccounts({ providers: [snapshot("claudeAgent", "claudeAgent")], accountFolders: false });
    await using _screen = await render(dialog());
    await act(async () => tile("Claude").click());
    await click("Next");
    expect(text()).not.toContain("Gets its own sign-in");
    await click("Add provider");
    expect(actions.onOpenChange).toHaveBeenCalledWith(false);
    expect(text()).not.toContain("Sign in to Claude 2");
  });

  it("offers no sign-in where it would replace a shared one", async () => {
    setupAccounts({
      providers: [
        snapshot("githubCopilot", "githubCopilot"),
        snapshot("githubCopilot_2", "githubCopilot", {
          setup: { canAuthenticate: true, sharedSignIn: true },
        }),
      ],
    });
    await using _screen = await render(dialog());
    await act(async () => tile("GitHub Copilot").click());
    await click("Next");
    expect(text()).toContain("GitHub Copilot keeps one sign-in per computer.");
    await click("Add provider");
    expect(text()).toContain("Uses the same sign-in as another provider on this computer.");
    expect(queryButton("Sign in")).toBeUndefined();
    await click("Done");
    expect(actions.onOpenChange).toHaveBeenCalledWith(false);
  });

  const second = (patch: Record<string, unknown>) => [
    snapshot("opencode", "opencode"),
    snapshot("opencode_2", "opencode", { ...signedOut, ...patch }),
  ];
  const methods = [{ id: "login", name: "Sign in" }];
  it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
    ["signing in", {}, { phase: "starting", methods }, "Starting sign-in…"],
    [
      "waiting for the browser",
      {},
      { phase: "waiting", methods, flowId: "flow", authorizationUrl: "https://example.test/" },
      "Waiting for you to finish in your browser…",
    ],
    [
      "failed",
      {},
      { phase: "failed", methods, message: "The login stopped." },
      "The login stopped.",
    ],
    ["cancelled", {}, { phase: "cancelled", methods }, "Sign-in cancelled."],
    ["program missing", { installed: false }, { phase: "idle", methods }, "Install OpenCode to"],
    [
      "free models only",
      { auth: { status: "unknown" }, message: "Free models only. Not signed in." },
      { phase: "idle", methods },
      "Free models only. Not signed in.",
    ],
  ])("has words for %s", async (_name, patch, auth, words) => {
    setupAccounts({ providers: second(patch), auth });
    await using _screen = await render(dialog());
    await add("OpenCode");
    // The first OpenCode keeps its own ID.
    expect(settingsHooks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ instanceId: "opencode_2" }),
    );
    await vi.waitFor(() => expect(text()).toContain(words));
  });

  it("works from the keyboard on a narrow screen", async () => {
    setupAccounts({
      providers: [
        snapshot("claudeAgent", "claudeAgent"),
        snapshot("claudeAgent_2", "claudeAgent", signedOut),
      ],
    });
    await page.viewport(390, 844);
    try {
      await using _screen = await render(dialog());
      await act(async () => tile("Claude").focus());
      await userEvent.keyboard(" ");
      expect(tile("Claude").getAttribute("aria-checked")).toBe("true");
      await act(async () => button("Next")!.focus());
      await userEvent.keyboard("{Enter}");
      // The name field has focus, so Enter adds it.
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(text()).toContain("Sign in to Claude 2"));
      const popup = document.querySelector('[role="dialog"]')!;
      await vi.waitFor(() => expect(popup.contains(document.activeElement)).toBe(true));
      expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth);
    } finally {
      await page.viewport(1280, 800);
    }
  });
});
