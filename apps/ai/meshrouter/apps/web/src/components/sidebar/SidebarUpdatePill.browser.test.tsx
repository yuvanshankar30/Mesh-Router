import type { DesktopUpdateState } from "@meshrouter/contracts/ipc";
import { getMessages } from "gt-react";
import type { CSSProperties } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render, stubGlobal } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { getClientSettings } from "../../hooks/useSettings";
import { COMPUTERS_EVENT, CONNECT_PHONE_EVENT } from "../connect/connectEvents";
import { ToastProvider } from "../ui/toast";
import { Sidebar, SidebarProvider } from "../ui/sidebar";
import { SidebarChromeFooter, SidebarPageRows } from "./SidebarChrome";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import type { UpdateEverythingRow } from "./updateEverything.logic";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    version: 0,
    isElectron: true,
    update: null as DesktopUpdateState | null,
    hasUpdates: false,
    rows: [] as ReadonlyArray<UpdateEverythingRow>,
    computer: null as { label: string } | null,
    connected: [] as ReadonlyArray<string>,
    configs: new Map<string, unknown>(),
    issues: true,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => {
      mocks.version += 1;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("../../state/desktopUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/desktopUpdate")>()),
  useDesktopUpdateState: (await import("react")).useSyncExternalStore.bind(
    null,
    mocks.subscribe,
    () => mocks.update,
  ),
}));
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  get isElectron() {
    return mocks.isElectron;
  },
}));
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  usePullRequestsSupported: () => true,
  useIssuesSupported: () => mocks.issues,
  usePrimaryEnvironment: () => mocks.computer,
  usePrimaryEnvironmentId: () => "studio",
  useConnectedEnvironmentIds: () => mocks.connected,
}));
vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useServerConfigs: () => mocks.configs,
}));
vi.mock("./useUpdateEverything", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useUpdateEverything: () => {
      useSyncExternalStore(mocks.subscribe, () => mocks.version);
      return {
        hasUpdates: mocks.hasUpdates,
        summary: "Update everything",
        version: null,
        providerCount: 0,
        rows: mocks.rows,
        machines: [],
        restarts: [],
      };
    },
  };
});

function nightlyUpdate(releaseNotes: DesktopUpdateState["releaseNotes"]): DesktopUpdateState {
  return {
    enabled: true,
    status: "available",
    channel: "nightly",
    currentVersion: "0.0.50-nightly.1",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: "0.0.50-nightly.2",
    downloadedVersion: null,
    releaseNotes,
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

function setup(
  update: DesktopUpdateState | null,
  {
    isElectron = true,
    hasUpdates = false,
    rows = [],
  }: {
    isElectron?: boolean;
    hasUpdates?: boolean;
    rows?: ReadonlyArray<UpdateEverythingRow>;
  } = {},
) {
  mocks.isElectron = isElectron;
  mocks.update = update;
  mocks.hasUpdates = hasUpdates;
  mocks.rows = rows;
}

describe("SidebarUpdatePill update everything", () => {
  it("checks this app too when it has no update on offer", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state: upToDate }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(upToDate, { hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).toHaveBeenCalledOnce();
  });

  it("avoids an empty 0-machine table and disables Update when only skipped machines remain", async () => {
    setup(null, {
      hasUpdates: true,
      rows: [
        {
          environmentId: null,
          label: "Remote box",
          app: null,
          skipped: "not connected",
          providers: [],
        },
      ],
    });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByText("1 skipped")).toBeVisible();
    await expect.element(page.getByText("Update 0 machines?")).not.toBeInTheDocument();
    await expect.element(page.getByRole("table")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Update", exact: true })).toBeDisabled();
  });

  it("still surfaces the update button for remote or provider updates when desktop updates are disabled", async () => {
    const disabled: DesktopUpdateState = {
      ...nightlyUpdate([]),
      enabled: false,
      status: "disabled",
      availableVersion: null,
      message: "Automatic updates on Linux require the AppImage or the .deb package.",
    };
    const checkForUpdate = vi.fn(async () => ({ checked: false, state: disabled }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(disabled, { isElectron: true, hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);

    const button = screen.getByRole("button", { name: "Update everything" });
    await expect.element(button).toBeVisible();
    await userEvent.click(button);

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).not.toHaveBeenCalled();
  });
});

describe("SidebarUpdatePill install", () => {
  it("moves the release notes into the install dialog when a screen reader opens it", async () => {
    using _bridge = stubGlobal("desktopBridge", { getLocalEnvironmentBootstraps: () => [] });
    setup({
      ...nightlyUpdate([
        { version: "0.0.50-nightly.2", items: ["Faster sidebar scrolling."], totalItems: 1 },
      ]),
      status: "downloaded",
      downloadedVersion: "0.0.50-nightly.2",
    });
    await using screen = await render(
      <>
        <SidebarUpdatePill />
        <ConfirmDialogHost />
      </>,
    );
    // Already loaded in the running app, where the dialog takes focus right after the press.
    await getMessages();
    await userEvent.tab();
    await expect.element(page.getByText("Faster sidebar scrolling.")).toBeVisible();

    // Screen readers turn Enter into a whole pointer press. Base UI ignores focus moves until its
    // 0 ms pointerdown timer fires, and in the app the dialog takes focus before that.
    const setTimeout = window.setTimeout;
    using _timers = vi
      .spyOn(window, "setTimeout")
      .mockImplementation(((run: () => void, ms?: number) =>
        setTimeout(run, ms || 250)) as typeof window.setTimeout);
    const button = screen.getByRole("button", { name: /restart and install/ }).element();
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

    await expect.element(page.getByRole("button", { name: "Confirm" })).toHaveFocus();
    const notes = page.getByText("Faster sidebar scrolling.");
    await expect
      .element(
        page
          .getByRole("region", { name: "Update release notes" })
          .getByText("Faster sidebar scrolling."),
      )
      .toBeVisible();
    await expect.element(notes).toHaveLength(1);
  });
});

describe("account menu", () => {
  it("turns notifications on, and says when the browser blocks them", async () => {
    await page.viewport(1280, 800);
    setup(null);
    const requestPermission = vi.fn(async () => "denied");
    using _notification = stubGlobal("Notification", { permission: "default", requestPermission });
    await using _screen = await render(
      <ToastProvider>
        <SidebarProvider>
          <Sidebar>
            <SidebarChromeFooter isElectron={false} />
          </Sidebar>
        </SidebarProvider>
      </ToastProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Account" }));
    const toggle = page.getByRole("menuitemcheckbox", { name: "Notifications with sound" });
    await expect.element(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(requestPermission).toHaveBeenCalledOnce();
    await expect.element(page.getByText("This browser blocks notifications")).toBeVisible();
    expect(getClientSettings()).toMatchObject({
      notificationMode: "notifications-and-sound",
      inAppNotificationsEnabled: true,
    });
    await userEvent.click(toggle);
    await vi.waitFor(() =>
      expect(getClientSettings()).toMatchObject({
        notificationMode: "off",
        inAppNotificationsEnabled: false,
      }),
    );
  });
});

describe("account menu without a website", () => {
  const openMenu = async () => {
    await page.viewport(1280, 800);
    setup(null, { isElectron: false });
    const screen = await render(
      <ToastProvider>
        <SidebarProvider>
          <Sidebar>
            <SidebarChromeFooter isElectron={false} />
          </Sidebar>
        </SidebarProvider>
      </ToastProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Account" }));
    return screen;
  };

  it.each([
    ["Connect a phone", CONNECT_PHONE_EVENT],
    ["Computers", COMPUTERS_EVENT],
  ])("opens %s from this computer's own page", async (name, event) => {
    const opened = vi.fn();
    window.addEventListener(event, opened);
    using _listener = {
      [Symbol.dispose]: () => window.removeEventListener(event, opened),
    };
    await using _screen = await openMenu();
    await userEvent.click(page.getByRole("menuitem", { name }));
    expect(opened).toHaveBeenCalledOnce();
  });

  it("names this computer on the button and at the top of the menu", async () => {
    mocks.computer = { label: "Studio Mac" };
    using _computer = { [Symbol.dispose]: () => void (mocks.computer = null) };
    await using screen = await openMenu();
    expect(screen.container.querySelector('button[aria-label="Account"]')!.textContent).toBe(
      "Studio Mac",
    );
    await expect.element(page.getByRole("menu").getByText("Studio Mac")).toBeVisible();
  });

  it("leaves it to the Devices window on the website", async () => {
    const meta = document.createElement("meta");
    meta.name = "meshrouter-gate";
    meta.content = "1";
    document.head.append(meta);
    using _gate = { [Symbol.dispose]: () => meta.remove() };
    await using _screen = await openMenu();
    await expect.element(page.getByRole("menuitem", { name: "Devices" })).toBeVisible();
    for (const name of ["Connect a phone", "Computers"]) {
      await expect.element(page.getByRole("menuitem", { name })).not.toBeInTheDocument();
    }
  });
});

describe("SidebarChromeFooter at the narrowest sidebar", () => {
  it.each([
    ["one update button", "up-to-date", 3],
    ["the manual update notice and Update everything", "manual", 4],
  ] as const)("keeps every button inside with %s", async (_, status, count) => {
    await page.viewport(1280, 800);
    setup({ ...nightlyUpdate([]), status }, { hasUpdates: true });
    await using screen = await render(
      <SidebarProvider style={{ "--sidebar-width": "13rem" } as CSSProperties}>
        <Sidebar>
          <SidebarChromeFooter isElectron />
        </Sidebar>
      </SidebarProvider>,
    );
    const update = screen.getByRole("button", { name: "Update everything" });
    await expect.element(update).toBeVisible();
    const footer = update.element().closest('[data-sidebar="footer"]')!;
    const buttons = [...footer.querySelectorAll("button")];
    expect(buttons).toHaveLength(count);
    // The usage ring comes after the updates.
    expect(
      Math.max(...buttons.map((button) => button.getBoundingClientRect().right)),
    ).toBeLessThanOrEqual(footer.getBoundingClientRect().right);
  });
});

describe("the sidebar's page rows", () => {
  it("takes a connected computer's answer and saves it for the next load", async () => {
    const key = "meshrouter:sidebar-pages";
    localStorage.setItem(key, JSON.stringify({ pullRequests: true, issues: true }));
    mocks.connected = ["studio"];
    mocks.configs = new Map([["studio", {}]]);
    mocks.issues = false;
    using _answer = {
      [Symbol.dispose]() {
        mocks.connected = [];
        mocks.configs = new Map();
        mocks.issues = true;
        localStorage.removeItem(key);
      },
    };
    await using _screen = await render(
      <SidebarProvider>
        <SidebarPageRows />
      </SidebarProvider>,
    );
    await expect.element(page.getByRole("button", { name: "Pull requests" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Issues" })).not.toBeInTheDocument();
    await vi.waitFor(() =>
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ pullRequests: true, issues: false }),
    );
  });
});
