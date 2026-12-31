import { OLD_THEME_ROSE } from "@meshrouter/contracts/legacyNames";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@meshrouter/shared/keybindings";
import { DEFAULT_CLIENT_SETTINGS } from "@meshrouter/contracts/settings";
import { EnvironmentId, ProjectId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { scopeProjectRef } from "@meshrouter/client-runtime/environment";
import type { EnvironmentProject } from "@meshrouter/client-runtime/state/shell";
import { act, render, stubGlobal } from "../../test/render";
import { CommandPalette } from "./CommandPaletteHost";
import { toastManager } from "./ui/toast";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId } from "../composerDraftStore";
import { openFolder } from "../lib/openFolder";
import { primaryServerKeybindingsAtom } from "../state/server";
import { filesystemEnvironment } from "../state/filesystem";
import { projectEnvironment } from "../state/projects";
import { serverEnvironment } from "../state/server";
import { sourceControlEnvironment } from "../state/sourceControl";

const createdProject = {
  _tag: "Success",
  value: { projectId: "project-created", workspaceRoot: "/workspace/new-project" },
} as const;

const scopes = vi.hoisted(() => ({
  denied: undefined as string | undefined,
  sourceControl: undefined as unknown,
  isBrowsePending: false,
  lookupRepository: vi.fn(),
  hasRemote: false,
  projects: [] as EnvironmentProject[],
  remoteProviders: [] as ServerProvider[],
  remoteSettings: {} as Record<string, unknown>,
  browse: vi.fn().mockResolvedValue({ _tag: "Success", value: { entries: [] } }),
  moveWorkspace: vi.fn().mockResolvedValue({ _tag: "Success" }),
  createNewProject: vi.fn<() => Promise<typeof createdProject>>(),
  openDraft: vi.fn<(projectRef?: ReturnType<typeof scopeProjectRef>) => Promise<void>>(),
  addProject:
    vi.fn<
      (command?: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly projectId: ProjectId; readonly workspaceRoot: string };
      }) => Promise<{ _tag: "Success"; value: Partial<EnvironmentProject> }>
    >(),
  waitForProject: vi.fn<() => Promise<EnvironmentProject | undefined>>(),
  updateSettings: vi.fn().mockResolvedValue({ _tag: "Success" }),
}));
const setup = (deniedScope?: string, sourceControl?: unknown, isBrowsePending = false) => {
  scopes.denied = deniedScope;
  scopes.sourceControl = sourceControl;
  scopes.hasRemote = false;
  scopes.projects = [];
  scopes.remoteProviders = [];
  scopes.remoteSettings = {};
  scopes.browse.mockReset().mockResolvedValue({ _tag: "Success", value: { entries: [] } });
  scopes.moveWorkspace.mockClear();
  scopes.createNewProject.mockReset().mockResolvedValue(createdProject);
  scopes.openDraft.mockReset().mockResolvedValue(undefined);
  scopes.updateSettings.mockClear();
  scopes.addProject.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { id: ProjectId.make("project-cloned") },
  });
  scopes.isBrowsePending = isBrowsePending;
  scopes.waitForProject.mockReset().mockResolvedValue(undefined);
};

vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: (atom: unknown) =>
    atom === primaryServerKeybindingsAtom ? DEFAULT_RESOLVED_KEYBINDINGS : [],
}));
vi.mock("../lib/archivedThreadsState", async (original) => ({
  ...(await original<typeof import("../lib/archivedThreadsState")>()),
  useArchivedThreadSnapshots: () => ({ snapshots: [], error: null, isLoading: false }),
}));
vi.mock("./ProjectFavicon", async (original) => ({
  ...(await original<typeof import("./ProjectFavicon")>()),
  ProjectFavicon: () => null,
}));
vi.mock("../hooks/useTheme", () => ({
  useRenderedAppearance: () => "light",
  useTheme: () => ({ theme: OLD_THEME_ROSE, resolvedTheme: "light", appearanceMode: "light" }),
}));
vi.mock("../hooks/useCustomThemes", () => ({ useCustomThemes: () => [] }));
vi.mock("../hooks/useEnvironmentTheme", () => ({ useEnvironmentThemeDefinitions: () => [] }));
vi.mock("../hooks/useSettings", async (original) => ({
  ...(await original<typeof import("../hooks/useSettings")>()),
  useClientSettings: () => DEFAULT_CLIENT_SETTINGS,
  useUpdateEnvironmentSettings: () => () => undefined,
}));
vi.mock("../hooks/useScratchProject", () => ({
  useScratchProject: () => ({
    scratchEnvironmentId: () => null,
    scratchWorkspaceRootFor: () => null,
  }),
}));
vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    handleNewThread: scopes.openDraft,
  }),
  useNewThreadHandler: () => async () => undefined,
}));
vi.mock("../hooks/useOpenPanelPullRequestUrl", () => ({ useOpenPanelPullRequestUrl: () => null }));
vi.mock("../connection/useDesktopLocalBootstraps", () => ({ useDesktopLocalBootstraps: () => [] }));
vi.mock("../state/use-atom-command", () => ({
  // The add-project destination step starts a clone and follows its project id.
  useAtomCommand: (command: unknown) =>
    command === projectEnvironment.createNew
      ? scopes.createNewProject
      : command === projectEnvironment.create
        ? scopes.addProject
        : command === projectEnvironment.moveThreadWorkspace
          ? scopes.moveWorkspace
          : command === serverEnvironment.updateSettings
            ? scopes.updateSettings
            : async () => ({ _tag: "Success", value: { projectId: "project-cloned" } }),
}));
vi.mock("../state/use-atom-query-runner", () => ({
  // Doubles as the add-project folder scan, which finds nothing to track.
  useAtomQueryRunner: (family: unknown) =>
    family === sourceControlEnvironment.repository ? scopes.lookupRepository : scopes.browse,
}));
vi.mock("../state/environments", async (original) => ({
  ...(await original<typeof import("../state/environments")>()),
  useEnvironments: () => ({
    environments: [
      {
        environmentId: "local",
        label: "Local",
        connection: { phase: "connected" },
        entry: { target: { _tag: "PrimaryConnectionTarget" } },
        serverConfig: {
          environment: { platform: { os: "linux" }, capabilities: { projectCloneTracking: true } },
          settings: { addProjectBaseDirectory: "/workspace/" },
          newProjectsRoot: "/workspace/",
          providers: [],
        },
      },
      ...(scopes.hasRemote
        ? [
            {
              environmentId: "remote",
              label: "Build machine",
              connection: { phase: "connected" },
              entry: { target: { _tag: "BearerConnectionTarget", connectionId: "saved:remote" } },
              serverConfig: {
                environment: { platform: { os: "linux" }, capabilities: {} },
                settings: { addProjectBaseDirectory: "/remote/", ...scopes.remoteSettings },
                providers: scopes.remoteProviders,
              },
            },
          ]
        : []),
    ],
  }),
  usePrimaryEnvironmentId: () => "local",
  useEnvironmentProviders: () =>
    new Map([
      ["local", []],
      ["remote", scopes.remoteProviders],
    ]),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => scopes.projects,
  usePaletteThreadShells: () => [],
  readVisibleThreadShells: () => [],
  useHiddenThreadKeys: () => new Set(),
  useAnyEnvironmentHiding: () => false,
  useEnvironmentThreadRefs: () => [],
  useServerConfigs: () => new Map(),
  useProjectOrganizationEnvironmentIds: () => new Set(),
  waitForProject: scopes.waitForProject,
}));
vi.mock("../state/queries", async (original) => ({
  ...(await original<typeof import("../state/queries")>()),
  useThreadSearch: (_environmentIds: unknown, query: string) => ({
    matches: [],
    query,
    isPending: false,
    isSettled: true,
    failed: false,
  }),
}));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  useEnvironmentScope: (_environmentId: unknown, scope: string) => scope !== scopes.denied,
  readEnvironmentScope: () => true,
  // The real hook reads an atom, and the stand-in for atoms above hands back no Set.
  useEnvironmentsWithScope: (
    environments: ReadonlyArray<{ readonly environmentId: string }>,
    scope: string,
  ) =>
    new Set(scope === scopes.denied ? [] : environments.map(({ environmentId }) => environmentId)),
}));
vi.mock("../state/filesystem", async (original) => ({
  ...(await original<typeof import("../state/filesystem")>()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock("../state/query", async (original) => ({
  ...(await original<typeof import("../state/query")>()),
  useEnvironmentQuery: (atom: unknown) => {
    const remoteBrowse = (partialPath: string) =>
      filesystemEnvironment.browse({
        environmentId: EnvironmentId.make("remote"),
        input: { partialPath },
      });
    const data =
      scopes.hasRemote && atom === remoteBrowse("/remote/")
        ? { parentPath: "/remote", entries: [{ name: "app", fullPath: "/remote/app" }] }
        : scopes.hasRemote && atom === remoteBrowse("/remote/app/")
          ? { parentPath: "/remote/app", entries: [] }
          : scopes.sourceControl;
    return { data, isLoading: false, isPending: scopes.isBrowsePending };
  },
}));

async function submitProjectAdd(source: string, input: string, draftId?: DraftId) {
  await act(() => openCommandPalette({ open: "add-project", ...(draftId && { draftId }) }));
  await page.getByText(source, { exact: true }).click();
  await page.getByRole("combobox").fill(input);
  await userEvent.keyboard("{Enter}");
}

const environmentId = EnvironmentId.make("local");

it("rejects a picked POSIX folder whose name ends in a space instead of adding its sibling", async () => {
  setup();
  scopes.projects = [
    {
      id: ProjectId.make("demo"),
      environmentId,
      title: "demo",
      workspaceRoot: "/workspace/demo",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-12-13T00:00:00.000Z",
      updatedAt: "2026-12-13T00:00:00.000Z",
    },
  ];
  using _bridge = stubGlobal("desktopBridge", {
    getWslState: async () => null,
    pickFolder: async () => "/workspace/demo ",
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  using toast = vi.spyOn(toastManager, "add");
  await act(() => openCommandPalette({ open: "add-project" }));
  await page.getByText("Local folder", { exact: true }).click();
  await act(() =>
    (page.getByRole("button", { name: /Open in/ }).element() as HTMLButtonElement).click(),
  );

  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        description:
          "This folder's name ends in whitespace, which project paths cannot keep. Rename the folder, then choose it again.",
      }),
    ),
  );
  expect(scopes.addProject).not.toHaveBeenCalled();
  expect(scopes.openDraft).not.toHaveBeenCalled();
});

it("opens the folder picked on this Mac as a project", async () => {
  setup();
  const postMessage = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null);
  using _webkit = stubGlobal("webkit", {
    messageHandlers: { meshrouterPickFolder: { postMessage } },
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openFolder());
  expect(document.querySelector('[role="combobox"]')).toBeNull();

  postMessage.mockResolvedValueOnce("/workspace/picked");
  await act(() => openFolder());
  await vi.waitFor(() => expect(scopes.openDraft).toHaveBeenCalledTimes(1));
  expect(scopes.addProject).toHaveBeenCalledTimes(1);
  expect(scopes.addProject.mock.calls[0]?.[0]).toMatchObject({
    environmentId,
    input: { workspaceRoot: "/workspace/picked" },
  });
});

it("shows only that the picked folder is opening until the server has made the project", async () => {
  setup();
  const reply = Promise.withResolvers<{ _tag: "Success"; value: { id: ProjectId } }>();
  scopes.addProject.mockReturnValue(reply.promise);
  using _webkit = stubGlobal("webkit", {
    messageHandlers: { meshrouterPickFolder: { postMessage: async () => "/workspace/picked" } },
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openFolder());
  await vi.waitFor(() => expect(scopes.addProject).toHaveBeenCalledTimes(1));
  await expect.element(page.getByText("Opening…")).toBeVisible();
  expect(document.body.textContent).toContain("picked");
  expect(document.body.textContent).not.toContain("Git URL");
  await act(async () => reply.resolve({ _tag: "Success", value: { id: ProjectId.make("made") } }));
  await vi.waitFor(() => expect(scopes.openDraft).toHaveBeenCalledTimes(1));
});

it("starts on the folder list where there is one computer and no folder window", async () => {
  setup();
  scopes.browse.mockReturnValue(new Promise(() => {}));
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openFolder());
  await expect.element(page.getByRole("combobox")).toHaveValue("/workspace/");
  expect(document.body.textContent).not.toContain("Git URL");
});

it("asks which computer, then lists its folders, where this device has no folder window", async () => {
  setup();
  scopes.hasRemote = true;
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openFolder());
  await page.getByText("Build machine", { exact: true }).click();
  await expect.element(page.getByRole("combobox")).toHaveValue("/remote/");
});

it.each([
  {
    submits: ["next", "right"],
    replies: [
      ["next", 0],
      ["right", 1],
    ],
    opens: "right",
  },
] as const)("opens only the newest folder when replies arrive %j", async (row) => {
  setup();
  const pending = new Map<string, PromiseWithResolvers<void>>();
  scopes.addProject.mockImplementation(async (command) => {
    if (!command) throw new Error("Missing create command");
    const reply = Promise.withResolvers<void>();
    pending.set(command.input.workspaceRoot, reply);
    await reply.promise;
    return { _tag: "Success", value: { id: command.input.projectId } };
  });
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  const [first, ...rest] = row.submits;
  await submitProjectAdd("Local folder", `/workspace/${first}`);
  for (const name of rest) {
    await page.getByRole("combobox").fill(`/workspace/${name}`);
    await userEvent.keyboard("{Enter}");
  }
  for (const [name, opens] of row.replies) {
    await act(async () => {
      const reply = pending.get(`/workspace/${name}`);
      reply?.resolve();
      await reply?.promise;
    });
    expect(scopes.openDraft).toHaveBeenCalledTimes(opens);
  }
  const creates = scopes.addProject.mock.calls.map(([command]) => command);
  expect(creates.map((command) => [command?.environmentId, command?.input.workspaceRoot])).toEqual([
    [environmentId, "/workspace/next"],
    [environmentId, "/workspace/right"],
  ]);
  const opened = creates.find(
    (command) => command?.input.workspaceRoot === `/workspace/${row.opens}`,
  );
  expect(scopes.openDraft).toHaveBeenLastCalledWith(
    expect.objectContaining({ environmentId, projectId: opened?.input.projectId }),
  );
});

it("allows an account for handover on the machine that has it", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.remoteProviders = [
    {
      instanceId: ProviderInstanceId.make("spare"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-13T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ];
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette());
  await page.getByRole("combobox").fill("runs out");
  await page.getByRole("option", { name: "When an account runs out...", exact: true }).click();
  await page.getByRole("option", { name: "Allow handover to spare (Build machine)" }).click();

  await vi.waitFor(() =>
    expect(scopes.updateSettings).toHaveBeenCalledWith({
      environmentId: "remote",
      input: { patch: { usageLimitHandoverAccounts: ["spare"] } },
    }),
  );
});

it("says that a pay-per-use account costs extra before it is allowed for handover", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.remoteProviders = [
    {
      instanceId: ProviderInstanceId.make("paid"),
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated", type: "apiKey" },
      checkedAt: "2026-12-13T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ];
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette());
  await page.getByRole("combobox").fill("runs out");
  await page.getByRole("option", { name: "When an account runs out...", exact: true }).click();
  await page
    .getByRole("option", { name: "Allow handover to paid (Build machine) (costs extra)" })
    .click();

  await vi.waitFor(() =>
    expect(scopes.updateSettings).toHaveBeenCalledWith({
      environmentId: "remote",
      input: {
        patch: {
          usageLimitHandoverAccounts: ["paid"],
          usageLimitHandoverPaidAccounts: ["paid"],
        },
      },
    }),
  );
});

it("forgets that an account may cost extra once it is turned off, also when it is on a plan now", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.remoteSettings = {
    usageLimitHandoverAccounts: ["once-paid"],
    usageLimitHandoverPaidAccounts: ["once-paid", "other"],
  };
  scopes.remoteProviders = [
    {
      instanceId: ProviderInstanceId.make("once-paid"),
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-13T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ];
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette());
  await page.getByRole("combobox").fill("runs out");
  await page.getByRole("option", { name: "When an account runs out...", exact: true }).click();
  await page
    .getByRole("option", { name: "Stop handing over to once-paid (Build machine)" })
    .click();

  await vi.waitFor(() =>
    expect(scopes.updateSettings).toHaveBeenCalledWith({
      environmentId: "remote",
      input: {
        patch: {
          usageLimitHandoverAccounts: [],
          usageLimitHandoverPaidAccounts: ["other"],
        },
      },
    }),
  );
});

it("starts a grouped project's thread on the checkout whose machine has a usable provider", async () => {
  setup();
  scopes.hasRemote = true;
  scopes.remoteProviders = [
    {
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-13T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ];
  const checkout = {
    id: ProjectId.make("demo-local"),
    environmentId,
    title: "demo",
    workspaceRoot: "/workspace/demo",
    repositoryIdentity: {
      canonicalKey: "github.com/example/demo",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/example/demo.git",
      },
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-12-13T00:00:00.000Z",
    updatedAt: "2026-12-13T00:00:00.000Z",
  } satisfies EnvironmentProject;
  const usable = {
    ...checkout,
    id: ProjectId.make("demo-remote"),
    environmentId: EnvironmentId.make("remote"),
    workspaceRoot: "/remote/demo",
  };
  scopes.projects = [checkout, usable];
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
  await act(() => openCommandPalette({ open: "new-thread-in" }));
  await page.getByRole("option", { name: /demo/ }).click();

  await vi.waitFor(() => expect(scopes.openDraft).toHaveBeenCalledOnce());
  expect(scopes.openDraft).toHaveBeenCalledWith(scopeProjectRef(usable.environmentId, usable.id));
});
