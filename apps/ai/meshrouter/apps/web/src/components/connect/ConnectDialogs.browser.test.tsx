import { qrCodePath } from "@meshrouter/client-runtime/qr-code-path";
import type { AuthClientSession } from "@meshrouter/contracts/auth";
import { AuthSessionId, EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { MESHROUTER_WEBSITE_COMPUTERS_URL } from "@meshrouter/contracts/meshrouterLinks";
import type { ServerDirectEndpoint } from "@meshrouter/contracts/server";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { ComputersView, pairingLinkProblem } from "./AddComputerDialog";
import { ConnectComputerButton } from "./ConnectComputerButton";
import { ConnectDialogsHost } from "./ConnectDialogsHost";
import { openComputers, openConnectPhone } from "./connectEvents";
import { ConnectPhoneView } from "./ConnectPhoneDialog";

const session = (sessionId: string, label: string, current: boolean) =>
  ({
    sessionId: AuthSessionId.make(sessionId),
    subject: "one-time-token",
    method: "bearer-access-token",
    client: { label, deviceType: "mobile" },
    connected: !current,
    current,
  }) as AuthClientSession;

const phoneView = (
  overrides: Partial<Parameters<typeof ConnectPhoneView>[0]> & {
    endpoints: ReadonlyArray<ServerDirectEndpoint>;
  },
) => (
  <ConnectPhoneView
    createCredential={async () => "CODE"}
    sessions={[]}
    error={null}
    deviceKey={null}
    onRemove={async () => true}
    {...overrides}
  />
);

const qrPath = () =>
  page.getByRole("img", { name: "QR code" }).element().querySelector("path")?.getAttribute("d");

describe("Connect a phone", () => {
  it("draws and copies a link to the same-network address, new at each opening", async () => {
    // Tailscale is listed first here: the same network still comes first.
    const endpoints = [
      { kind: "tailnet", httpBaseUrl: "https://box.example.com/" },
      { kind: "lan", httpBaseUrl: "http://192.168.1.20:3773/" },
    ] as const;
    let minted = 0;
    const createCredential = async () => `CODE${++minted}`;
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    using _clipboard = { [Symbol.dispose]: () => writeText.mockRestore() };

    await using screen = await render(phoneView({ endpoints, createCredential }));
    const first = "http://192.168.1.20:3773/pair#token=CODE1";
    await expect.element(page.getByRole("img", { name: "QR code" })).toBeVisible();
    expect(qrPath()).toBe(qrCodePath(first, "M", 2).path);
    // The secret is drawn, never written into the page.
    expect(document.body.innerHTML).not.toContain("CODE1");
    await userEvent.click(page.getByRole("button", { name: "Copy link" }));
    await expect.poll(() => writeText.mock.calls).toEqual([[first]]);

    await userEvent.click(page.getByRole("button", { name: "box.example.com" }));
    expect(qrPath()).toBe(qrCodePath("https://box.example.com/pair#token=CODE1", "M", 2).path);

    // Closing the window unmounts this; the next opening asks again.
    await screen.rerender(null);
    await screen.rerender(phoneView({ endpoints, createCredential }));
    await expect.element(page.getByRole("img", { name: "QR code" })).toBeVisible();
    expect(qrPath()).toBe(qrCodePath("http://192.168.1.20:3773/pair#token=CODE2", "M", 2).path);
    expect(minted).toBe(2);
  });

  it("takes the code away when it stops working, and makes a new one", async () => {
    using _timers = fakeTimers({ now: 0 });
    const endpoints = [{ kind: "lan", httpBaseUrl: "http://192.168.1.20:3773/" }] as const;
    let minted = 0;
    const createCredential = async () => `CODE${++minted}`;
    await using _screen = await render(phoneView({ endpoints, createCredential }));
    await vi.waitFor(() => expect(qrPath()).toBeDefined());

    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(page.getByRole("img", { name: "QR code" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Copy link" }).query()).toBeNull();
    expect(page.getByText("The code expired.").query()).not.toBeNull();

    (page.getByRole("button", { name: "New code" }).element() as HTMLElement).click();
    await vi.waitFor(() =>
      expect(qrPath()).toBe(qrCodePath("http://192.168.1.20:3773/pair#token=CODE2", "M", 2).path),
    );
  });

  it("says how to let phones in when no address is reachable, and makes no link", async () => {
    const createCredential = vi.fn(async () => "CODE");
    await using _screen = await render(phoneView({ endpoints: [], createCredential }));

    await expect.element(page.getByText("Phones can't reach this computer yet.")).toBeVisible();
    // A computer that does not say what it runs gets all three systems.
    for (const command of [
      "apps/ai/ops/mac/meshrouter.sh lan on",
      "apps/ai/ops/linux/meshrouter.sh lan on",
      "windows\\meshrouter.ps1 lan on",
      "apps/ai/ops/mac/meshrouter.sh link --tailscale",
      "apps/ai/ops/linux/meshrouter.sh link --tailscale",
      "windows\\meshrouter.ps1 link -Tailscale",
      "bin.mjs serve --lan",
      "bin.mjs pair --tailscale",
    ]) {
      await expect.element(page.getByText(command, { exact: false })).toBeVisible();
    }
    // A long command goes on in the next line between two words, not inside one.
    const command = page
      .getByText("bin.mjs serve --lan", { exact: false })
      .element() as HTMLElement;
    const start = command.textContent.lastIndexOf("serve");
    const word = document.createRange();
    for (let width = 26; width > 18; width -= 0.5) {
      command.style.width = `${width}rem`;
      word.setStart(command.firstChild!, start);
      word.setEnd(command.firstChild!, start + "serve".length);
      expect(word.getClientRects()).toHaveLength(1);
    }
    expect(page.getByRole("img", { name: "QR code" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Copy link" }).query()).toBeNull();
    expect(createCredential).not.toHaveBeenCalled();
  });

  it.each([
    ["darwin", "ops/mac/", ["ops/linux/", "ops\\windows\\"]],
    ["linux", "ops/linux/", ["ops/mac/", "ops\\windows\\"]],
    ["windows", "ops\\windows\\", ["ops/mac/", "ops/linux/"]],
  ] as const)("shows a %s computer only its own commands", async (platform, own, others) => {
    await using screen = await render(phoneView({ endpoints: [], platform }));

    await expect.element(page.getByText("Phones can't reach this computer yet.")).toBeVisible();
    const commands = [...screen.container.ownerDocument.querySelectorAll("code")].map(
      (code) => code.textContent ?? "",
    );
    // Background and by hand, each for the same Wi-Fi and for Tailscale.
    expect(commands).toHaveLength(4);
    expect(commands.filter((command) => command.includes(own))).toHaveLength(2);
    for (const other of others) {
      expect(commands.filter((command) => command.includes(other))).toEqual([]);
    }
  });

  it("removes a connected device after asking, never this browser", async () => {
    const removed = vi.fn();
    function Devices() {
      const [sessions, setSessions] = useState([
        session("here", "This Mac", true),
        session("phone", "iPhone", false),
      ]);
      return phoneView({
        endpoints: [],
        sessions,
        onRemove: async (sessionId) => {
          removed(sessionId);
          setSessions((all) => all.filter((entry) => entry.sessionId !== sessionId));
          return true;
        },
      });
    }
    await using _screen = await render(
      <>
        <Devices />
        <ConfirmDialogHost />
      </>,
    );

    await expect.element(page.getByText("iPhone", { exact: true })).toBeVisible();
    expect(page.getByText("This Mac", { exact: true }).query()).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    await expect.element(page.getByText("Remove iPhone?")).toBeVisible();
    expect(removed).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Confirm" }));
    await expect.element(page.getByText("No other devices are connected.")).toBeVisible();
    expect(removed).toHaveBeenCalledExactlyOnceWith("phone");
  });
});

describe("the website's own token", () => {
  it("is named, and removing it says how to get it back", async () => {
    await using _screen = await render(
      <>
        {phoneView({ endpoints: [], sessions: [session("gate", "gate:mac@example", false)] })}
        <ConfirmDialogHost />
      </>,
    );
    await expect.element(page.getByText("Your website", { exact: true })).toBeVisible();
    await expect.element(page.getByText("gate:mac@example")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    await expect.element(page.getByText(/until you run renew on it/)).toBeVisible();
    expect(page.getByText(/new pairing link/).query()).toBeNull();
  });
});

describe("the Connect a computer button", () => {
  it("opens the Computers window on this computer's own page", async () => {
    await using _screen = await render(
      <>
        <ConnectComputerButton />
        <ConnectDialogsHost />
      </>,
    );
    await userEvent.click(page.getByRole("button", { name: "Connect a computer" }));
    await expect.element(page.getByRole("dialog", { name: "Computers" })).toBeVisible();
  });

  it("says how a computer is added on the website, which cannot add one itself", async () => {
    const meta = document.createElement("meta");
    meta.name = "meshrouter-gate";
    meta.content = "1";
    document.head.append(meta);
    using _gate = { [Symbol.dispose]: () => meta.remove() };
    await using _screen = await render(<ConnectComputerButton />);
    await expect
      .element(page.getByRole("link", { name: "How to add a computer to your website" }))
      .toHaveAttribute("href", MESHROUTER_WEBSITE_COMPUTERS_URL);
    expect(page.getByText("Connect a computer").query()).toBeNull();
  });
});

describe("Computers", () => {
  const here = EnvironmentId.make("environment-1");
  const studio = EnvironmentId.make("environment-2");
  const studioRow = (enabled: boolean) => ({
    environmentId: studio,
    label: "Studio",
    displayUrl: "192.168.1.30:3773",
    entry: { enabled },
  });
  const paste = async (link: string) => {
    await page.getByRole("textbox", { name: "Pairing link" }).fill(link);
    await userEvent.click(page.getByRole("button", { name: "Add a computer" }));
  };

  it("adds a computer from its link and removes it after asking", async () => {
    const added = vi.fn(async (_link: string) => ({ environmentId: studio }));
    const removed = vi.fn();
    await using _screen = await render(
      <>
        <ComputersView
          computers={[studioRow(true)]}
          primaryEnvironmentId={here}
          onAdd={added}
          onEnable={() => {}}
          onRemove={removed}
        />
        <ConfirmDialogHost />
      </>,
    );

    // The same paragraph as the sentence before it, so matched as a part of it.
    await expect
      .element(page.getByText(/On a computer without a screen, run its link command\./))
      .toBeVisible();
    await paste(" http://192.168.1.30:3773/pair#token=ABC ");
    await expect.element(page.getByRole("textbox", { name: "Pairing link" })).toHaveValue("");
    expect(added).toHaveBeenCalledExactlyOnceWith("http://192.168.1.30:3773/pair#token=ABC");

    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    await expect.element(page.getByText("Remove Studio?")).toBeVisible();
    expect(removed).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Confirm" }));
    await expect.poll(() => removed.mock.calls).toEqual([[studio]]);
  });

  it("switches a computer on again, and shows no button for one that is on", async () => {
    const enabled = vi.fn();
    const view = (on: boolean) => (
      <ComputersView
        computers={[studioRow(on)]}
        primaryEnvironmentId={here}
        onAdd={async () => null}
        onEnable={enabled}
        onRemove={() => {}}
      />
    );
    await using screen = await render(view(false));
    await userEvent.click(page.getByRole("button", { name: "Turn on Studio" }));
    expect(enabled).toHaveBeenCalledExactlyOnceWith(studio);
    await screen.rerender(view(true));
    expect(page.getByRole("button", { name: "Turn on Studio" }).query()).toBeNull();
  });

  it("keeps the link and shows no error after a no on the way", async () => {
    const added = vi.fn(async (_link: string) => null);
    await using _screen = await render(
      <ComputersView
        computers={[]}
        primaryEnvironmentId={here}
        onAdd={added}
        onEnable={() => {}}
        onRemove={() => {}}
      />,
    );
    const link = "http://192.168.1.30:3773/pair#token=ABC";
    await paste(link);
    await vi.waitFor(() => expect(added).toHaveBeenCalled());
    const add = page.getByRole("button", { name: "Add a computer" });
    await expect.element(add).toBeEnabled();
    await expect.element(page.getByRole("textbox", { name: "Pairing link" })).toHaveValue(link);
    expect(page.getByRole("alert").query()).toBeNull();
  });

  it("does not try a link that cannot work, and says when it is this computer's", async () => {
    const added = vi.fn(async (_link: string) => ({ environmentId: here }));
    await using _screen = await render(
      <ComputersView
        computers={[]}
        primaryEnvironmentId={here}
        onAdd={added}
        onEnable={() => {}}
        onRemove={() => {}}
      />,
    );

    await paste("http://127.0.0.1:3773/pair#token=ABC");
    await expect.element(page.getByText(/only works on the computer that made it/)).toBeVisible();
    expect(added).not.toHaveBeenCalled();

    await paste("http://192.168.1.20:3773/pair#token=ABC");
    await expect.element(page.getByText("That link is for this computer.")).toBeVisible();
  });

  it("knows which links a page can use", () => {
    expect(pairingLinkProblem("http://192.168.1.30:3773/pair#token=A", "http:")).toBeNull();
    expect(pairingLinkProblem("http://192.168.1.30:3773/pair#token=A", "https:")).toBe("insecure");
    expect(pairingLinkProblem("https://box.example.com/pair#token=A", "https:")).toBeNull();
    expect(pairingLinkProblem("http://localhost:3773/pair#token=A", "http:")).toBe("loopback");
    expect(pairingLinkProblem("http://[::1]:3773/pair#token=A", "http:")).toBe("loopback");
    expect(pairingLinkProblem("not a link", "https:")).toBeNull();
  });
});

describe("the menu and Mac app events", () => {
  const open = () => render(<ConnectDialogsHost />);

  it.each([
    ["Connect a phone", openConnectPhone],
    ["Computers", openComputers],
  ])("open %s on this computer's own page", async (name, send) => {
    await using _screen = await open();
    await act(send);
    await expect.element(page.getByRole("dialog", { name })).toBeVisible();
  });

  it("open nothing on the website", async () => {
    const meta = document.createElement("meta");
    meta.name = "meshrouter-gate";
    meta.content = "1";
    document.head.append(meta);
    using _gate = { [Symbol.dispose]: () => meta.remove() };
    await using _screen = await open();
    await act(openConnectPhone);
    await act(openComputers);
    expect(page.getByRole("dialog").query()).toBeNull();
  });
});
