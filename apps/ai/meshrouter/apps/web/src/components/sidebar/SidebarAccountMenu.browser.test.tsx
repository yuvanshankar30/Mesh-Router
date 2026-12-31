import type { CSSProperties } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render, stubGlobal } from "../../../test/render";
import { forgetAccountName, useAccountName } from "../../gate/accountName";
import { clearEarlierSession } from "../../gate/session";
import { THEME_APPEARANCE_MODE_STORAGE_KEY } from "../../themePalette";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { ToastProvider } from "../ui/toast";
import { Sidebar, SidebarProvider } from "../ui/sidebar";
import { SidebarAccountMenu } from "./SidebarAccountMenu";
import { SidebarChromeFooter, SidebarPageRows } from "./SidebarChrome";

const PAGE_ROWS_KEY = "meshrouter:sidebar-pages";

/** Nothing remembered from the test before, and nothing left for the next. */
function fresh(): Disposable {
  const clear = () => {
    forgetAccountName();
    localStorage.removeItem(PAGE_ROWS_KEY);
  };
  clear();
  return { [Symbol.dispose]: clear };
}

/** The page the gate serves, signed in as a made-up person. */
function website(email = "jordan.rivera@example.com") {
  const meta = document.createElement("meta");
  meta.name = "meshrouter-gate";
  meta.content = "1";
  document.head.append(meta);
  const fetch = vi.fn(async () => Response.json({ email }));
  const stub = stubGlobal("fetch", fetch);
  return {
    fetch,
    [Symbol.dispose]() {
      stub[Symbol.dispose]();
      meta.remove();
    },
  };
}

const footer = () => (
  <ToastProvider>
    <SidebarProvider style={{ "--sidebar-width": "13rem" } as CSSProperties}>
      <Sidebar>
        <SidebarChromeFooter isElectron={false} />
      </Sidebar>
    </SidebarProvider>
    <ConfirmDialogHost />
  </ToastProvider>
);

async function openMenu({
  locale,
  account = "Account",
}: { locale?: string; account?: string } = {}) {
  await page.viewport(1280, 800);
  const screen = await render(footer(), locale ? { locale } : {});
  await userEvent.click(page.getByRole("button", { name: account, exact: true }));
  await expect.element(page.getByRole("menu")).toBeVisible();
  return screen;
}

const radio = (name: string) => page.getByRole("menuitemradio", { name, exact: true });
const menuItem = (name: string) => page.getByRole("menuitem", { name, exact: true });

describe("account menu", () => {
  it("chooses the appearance from one row with Left and Right", async () => {
    using _fresh = fresh();
    using _theme = {
      [Symbol.dispose]: () => {
        localStorage.removeItem(THEME_APPEARANCE_MODE_STORAGE_KEY);
        document.documentElement.classList.remove("dark");
      },
    };
    await using _screen = await openMenu();
    const tops = ["System", "Light", "Dark"].map(
      (name) => radio(name).element().getBoundingClientRect().top,
    );
    expect(new Set(tops).size).toBe(1);
    await expect.element(radio("System")).toBeChecked();

    (radio("System").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(radio("Light")).toBeChecked();
    await expect.element(radio("Light")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(radio("Dark")).toBeChecked();
    // The row's end stops; the menu stays open.
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(radio("Dark")).toBeChecked();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(radio("Light")).toBeChecked();

    // Up and Down leave the whole row, not one button of it.
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "Notifications with sound" }))
      .toHaveFocus();
  });

  it.each([true, false])(
    "offers to connect a phone only where a computer serves the page (%s)",
    async (hasOwnComputer) => {
      await using _screen = await render(
        <SidebarProvider>
          <SidebarAccountMenu hasOwnComputer={hasOwnComputer} onOpenSettings={() => {}} />
        </SidebarProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: "Account" }));
      await expect.element(page.getByRole("menuitem", { name: "Computers" })).toBeVisible();
      expect(page.getByRole("menuitem", { name: "Connect a phone" }).query() !== null).toBe(
        hasOwnComputer,
      );
      expect(page.getByText("This computer").query() !== null).toBe(hasOwnComputer);
    },
  );

  it("shows the name the startup check read, without asking the gate again", async () => {
    using _fresh = fresh();
    using _storage = {
      [Symbol.dispose]: () => {
        localStorage.clear();
        sessionStorage.clear();
      },
    };
    using signedIn = website();
    signedIn.fetch.mockImplementation(async () =>
      Response.json({ email: "jordan.rivera@example.com", createdAt: "2026-01-01T00:00:00.000Z" }),
    );
    await clearEarlierSession();
    await using _screen = await render(footer());
    await expect.element(page.getByText("Jordan.rivera", { exact: true })).toBeVisible();
    expect(signedIn.fetch).toHaveBeenCalledOnce();
  });

  it("shows the name and full email of the person signed in on the website", async () => {
    using _fresh = fresh();
    using _website = website();
    await using _screen = await openMenu();
    const menu = page.getByRole("menu");
    await expect.element(menu.getByText("Jordan.rivera", { exact: true })).toBeVisible();
    await expect.element(menu.getByText("jordan.rivera@example.com")).toBeVisible();
    await expect.element(menu.getByText("This computer")).not.toBeInTheDocument();
  });

  it("has Settings as a row and no gear or Wrapped", async () => {
    using _fresh = fresh();
    await using screen = await openMenu();
    await expect.element(menuItem("Settings")).toBeVisible();
    await expect.element(menuItem("Wrapped 2026")).not.toBeInTheDocument();
    expect(screen.container.querySelector('button[aria-label="Settings"]')).toBeNull();
    await userEvent.click(menuItem("Settings"));
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toMatch(/^\/settings/));
  });

  it("wraps a long label instead of cutting it or putting it under the switch", async () => {
    using _fresh = fresh();
    await using _screen = await openMenu({ locale: "de", account: "Konto" });
    const row = page.getByRole("menuitemcheckbox").element();
    const label = [...row.querySelectorAll("span")].find(
      (span) => span.textContent === "Benachrichtigungen mit Ton" && span.childElementCount === 0,
    )!;
    const toggle = row.querySelector(":scope > span:last-child")!;
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
    expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
      toggle.getBoundingClientRect().left,
    );
    // The words the old Settings button used stay translated.
    await expect.element(menuItem("Einstellungen")).toBeVisible();
    const popup = page.getByRole("menu").element();
    expect(popup.getBoundingClientRect().width).toBe(240);
  });

  it("draws the knob of a switched-off sound switch lighter than its track in the dark", async () => {
    using _fresh = fresh();
    document.documentElement.classList.add("dark");
    using _dark = {
      [Symbol.dispose]: () => document.documentElement.classList.remove("dark"),
    };
    await using _screen = await openMenu();
    const item = page.getByRole("menuitemcheckbox").element();
    await expect.element(page.getByRole("menuitemcheckbox")).not.toBeChecked();
    const knob = item.querySelector(":scope > span:last-child > span")!;
    // "oklab(0.708 0 0)": the first number is the lightness, 0 for the black of the page.
    const [lightness] = getComputedStyle(knob).backgroundColor.match(/[\d.]+/)!;
    expect(Number(lightness)).toBeGreaterThan(0.5);
  });

  it("asks before signing out, with a Sign out button", async () => {
    using _fresh = fresh();
    using _website = website();
    await using _screen = await openMenu();
    await userEvent.click(menuItem("Sign out everywhere"));
    await expect
      .element(page.getByRole("alertdialog").getByRole("button", { name: "Sign out" }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
  });
});

describe("the account's name", () => {
  const probe = () => {
    const seen: Array<string> = [];
    function Probe() {
      seen.push(useAccountName().name ?? "-");
      return null;
    }
    return { seen, element: <Probe /> };
  };

  it("asks nobody when there is no website", async () => {
    using _fresh = fresh();
    const fetch = vi.fn(async () => Response.json({}));
    using _fetch = stubGlobal("fetch", fetch);
    const name = probe();
    await using _screen = await render(name.element);
    expect(fetch).not.toHaveBeenCalled();
    expect(name.seen.at(-1)).toBe("-");
  });

  it("is there in the first frame of the next mount", async () => {
    using _fresh = fresh();
    using gate = website();
    const first = probe();
    {
      await using _screen = await render(first.element);
      await vi.waitFor(() => expect(first.seen.at(-1)).toBe("Jordan.rivera"));
    }
    const second = probe();
    await using _screen = await render(second.element);
    expect(second.seen[0]).toBe("Jordan.rivera");
    expect(gate.fetch).toHaveBeenCalledOnce();
  });
});

describe("the sidebar's page rows", () => {
  const rows = () => (
    <SidebarProvider>
      <SidebarPageRows />
    </SidebarProvider>
  );
  const row = (name: string) => page.getByRole("button", { name, exact: true });

  it("shows the last answer before any computer answers", async () => {
    using _fresh = fresh();
    localStorage.setItem(PAGE_ROWS_KEY, JSON.stringify({ pullRequests: true, issues: true }));
    await using _screen = await render(rows());
    await expect.element(row("Issues")).toBeVisible();
    await expect.element(row("Pull requests")).toBeVisible();
  });

  it("stays without them when nothing was ever saved", async () => {
    using _fresh = fresh();
    await using _screen = await render(rows());
    await expect.element(row("Usage")).toBeVisible();
    await expect.element(row("Issues")).not.toBeInTheDocument();
  });
});
