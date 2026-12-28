import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render, stubGlobal } from "../../test/render";
import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { SidebarChromeFooter } from "../components/sidebar/SidebarChrome";
import { Sidebar, SidebarProvider } from "../components/ui/sidebar";
import { DevicesDialog } from "./DevicesDialog";

// Fixed, so "today" does not depend on when the test runs.
const NOW = Date.UTC(2026, 0, 15, 12);
const now = new Date(NOW).toISOString();
const browser = { id: "a", name: null, createdAt: now, seenAt: now, current: true, watch: false };
const phone = {
  id: "b",
  name: "iPhone 17 Pro",
  createdAt: now,
  seenAt: now,
  current: false,
  watch: true,
};
const markup = {
  id: "c",
  name: "<img src=x>",
  createdAt: now,
  seenAt: "2020-01-02T12:00:00.000Z",
  current: false,
  watch: false,
};

const open = () =>
  render(
    <>
      <DevicesDialog open onOpenChange={() => {}} />
      <ConfirmDialogHost />
    </>,
  );

it("lists the devices, names as plain text, and removes one after asking", async () => {
  let devices = [browser, phone, markup];
  const sent = vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "/gate/devices/remove") return Response.json(devices);
    const { id } = JSON.parse(String(init?.body)) as { id: string };
    devices = devices.filter((device) => device.id !== id);
    return new Response(null, { status: 204 });
  });
  using _fetch = stubGlobal("fetch", sent);
  vi.setSystemTime(NOW);
  using _time = { [Symbol.dispose]: () => void vi.useRealTimers() };
  await using _screen = await open();

  await expect.element(page.getByText("This browser")).toBeVisible();
  await expect.element(page.getByText("iPhone 17 Pro")).toBeVisible();
  await expect.element(page.getByText("With Apple Watch.")).toBeVisible();
  await expect.element(page.getByText("<img src=x>")).toBeVisible();
  expect(document.querySelector('img[src="x"]')).toBeNull();
  await expect.element(page.getByText(/Last used today\./)).toHaveLength(2);
  await expect.element(page.getByText(/Last used Jan 2\./)).toBeVisible();
  // None for this browser.
  await expect.element(page.getByRole("button", { name: "Remove" })).toHaveLength(2);
  // Each says which device it removes.
  await expect
    .element(page.getByRole("button", { name: "Remove" }).first())
    .toHaveAccessibleDescription("iPhone 17 Pro");
  await expect
    .element(page.getByRole("link", { name: "Connect a device" }))
    .toHaveAttribute("href", "/signin/connect");

  await userEvent.click(page.getByRole("button", { name: "Remove" }).first());
  await expect.element(page.getByText("Remove iPhone 17 Pro?")).toBeVisible();
  await expect
    .element(page.getByText("It is signed out now, and so is its Apple Watch."))
    .toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Confirm" }));
  await expect.element(page.getByRole("button", { name: "Remove" })).toHaveLength(1);
  expect(page.getByText("iPhone 17 Pro", { exact: true }).query()).toBeNull();
  // Its button is gone: focus stays in this window, on the list.
  await expect.poll(() => document.activeElement?.getAttribute("data-slot")).toBe("settings-group");
});

const removeFirst = async () => {
  await userEvent.click(page.getByRole("button", { name: "Remove" }).first());
  await userEvent.click(page.getByRole("button", { name: "Confirm" }));
};

it("says when a removal fails, keeps the list, and clears the error on coming back", async () => {
  let online = true;
  using _fetch = stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (!online || url === "/gate/devices/remove") throw new TypeError("offline");
      return Response.json([browser, phone]);
    }),
  );
  await using _screen = await open();
  const error = page.getByText("Couldn't reach MeshRouter. Try again.");
  const retry = page.getByRole("button", { name: "Try again" });

  await removeFirst();
  await expect.element(error).toBeVisible();
  await expect.element(page.getByText("iPhone 17 Pro", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Remove" })).toBeEnabled();

  window.dispatchEvent(new Event("focus"));
  await expect.poll(() => error.query()).toBeNull();

  // A reload that gets no answer keeps the good list, and offers another go.
  online = false;
  window.dispatchEvent(new Event("focus"));
  await expect.element(error).toBeVisible();
  await expect.element(page.getByText("iPhone 17 Pro", { exact: true })).toBeVisible();
  online = true;
  await userEvent.click(retry);
  await expect.poll(() => error.query()).toBeNull();
});

it("shows the removal under way, and ignores an older list that answers late", async () => {
  let devices = [browser, phone, markup];
  let reads = 0;
  let online = true;
  const late = Promise.withResolvers<Response>();
  const removal = Promise.withResolvers<Response>();
  using _fetch = stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url === "/gate/devices/remove") return removal.promise;
      // The second read is the reload that starts before the removal and answers after it.
      if (++reads === 2) return late.promise;
      return online ? Promise.resolve(Response.json(devices)) : Promise.reject(new TypeError());
    }),
  );
  await using _screen = await open();
  await expect.element(page.getByText("iPhone 17 Pro", { exact: true })).toBeVisible();
  window.dispatchEvent(new Event("focus"));

  await removeFirst();
  const buttons = page.getByRole("button", { name: "Remove" });
  await expect.element(buttons.first()).toBeDisabled();
  await expect.element(buttons.last()).toBeDisabled();
  expect(buttons.first().element().querySelector("svg")).not.toBeNull();
  expect(buttons.last().element().querySelector("svg")).toBeNull();

  const before = Response.json(devices);
  devices = [browser, markup];
  removal.resolve(new Response(null, { status: 204 }));
  await expect.element(buttons).toHaveLength(1);
  const readLate = vi.spyOn(before, "json");
  late.resolve(before);
  await vi.waitFor(() => expect(readLate).toHaveResolved());
  // A failed read keeps the list, so its error shows that the late answer has had its turn.
  online = false;
  window.dispatchEvent(new Event("focus"));
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(page.getByText("iPhone 17 Pro", { exact: true }).query()).toBeNull();
});

it.each([
  [
    "a connected app's session",
    async () => Response.json({ error: "website_only" }, { status: 403 }),
    "See and remove devices on your website, in a browser.",
  ],
  [
    "no answer",
    async () => Promise.reject(new TypeError("offline")),
    "Couldn't reach MeshRouter. Try again.",
  ],
])("says so for %s", async (_, response, text) => {
  using _fetch = stubGlobal("fetch", vi.fn(response));
  await using _screen = await open();
  await expect.element(page.getByText(text)).toBeVisible();
  expect(page.getByRole("button", { name: "Remove" }).query()).toBeNull();
  await expect.element(page.getByRole("link", { name: "Connect a device" })).toBeVisible();
});

it.each([
  ["1", 1],
  ["", 0],
])("offers Devices and Sign out only behind the gate (%j)", async (gate, count) => {
  vi.stubEnv("VITE_T3_GATE", gate);
  using _env = { [Symbol.dispose]: () => vi.unstubAllEnvs() };
  await page.viewport(1280, 800);
  using _fetch = stubGlobal(
    "fetch",
    vi.fn(async () => Response.json([])),
  );
  await using _screen = await render(
    <SidebarProvider>
      <Sidebar>
        <SidebarChromeFooter isElectron={false} />
      </Sidebar>
    </SidebarProvider>,
  );
  await userEvent.click(page.getByRole("button", { name: "Account" }));
  await expect.element(page.getByRole("menuitem", { name: "Wrapped 2026" })).toBeVisible();
  for (const name of ["Devices", "Sign out", "Sign out everywhere"]) {
    await expect.element(page.getByRole("menuitem", { name, exact: true })).toHaveLength(count);
  }
});
