import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/components/workflows/WorkflowsPage";
import "~/index.css";
import { installFakeEnvironment } from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { act } from "../../../test/render";

const OPEN_KEY = "chat_thread_sidebar_open";
const sidebarState = () =>
  document.querySelector('[data-slot="sidebar"]')?.getAttribute("data-state");

it("a visit to Workflows takes the sidebar's room and saves nothing", async () => {
  await page.viewport(1440, 900);
  localStorage.removeItem(OPEN_KEY);
  using _environment = installFakeEnvironment([]);
  await using app = await openApp("/workflows");
  await vi.waitFor(() => expect(sidebarState()).toBe("collapsed"));
  // A reload or a crash here opens the app as the person left it.
  expect(localStorage.getItem(OPEN_KEY)).toBeNull();

  await act(() => app.router.navigate({ to: "/" }));
  await vi.waitFor(() => expect(sidebarState()).toBe("expanded"));
  expect(localStorage.getItem(OPEN_KEY)).toBeNull();
});

it("a sidebar opened and closed by hand inside Workflows is saved as usual", async () => {
  await page.viewport(1440, 900);
  localStorage.removeItem(OPEN_KEY);
  using _environment = installFakeEnvironment([]);
  await using app = await openApp("/workflows");
  await vi.waitFor(() => expect(sidebarState()).toBe("collapsed"));
  const toggle = () => userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
  await toggle();
  await vi.waitFor(() => expect(sidebarState()).toBe("expanded"));
  await toggle();
  await vi.waitFor(() => expect(localStorage.getItem(OPEN_KEY)).toBe("false"));
  // On screen as it was saved, so a reload changes nothing.
  await act(() => app.router.navigate({ to: "/" }));
  await vi.waitFor(() => expect(app.router.state.location.pathname).not.toBe("/workflows"));
  expect(sidebarState()).toBe("collapsed");
  localStorage.removeItem(OPEN_KEY);
});
