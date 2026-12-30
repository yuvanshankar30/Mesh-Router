import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { ThreadLoadFailedState, UnreachableEnvironmentState } from "./ThreadRouteView";

const show = (view: ReactNode) => {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => view }),
    history: createMemoryHistory(),
  });
  return render(<RouterProvider router={router} />);
};

describe("a thread that cannot be shown", () => {
  it("shows the load error without calling the computer offline, and retries", async () => {
    const retry = vi.fn();
    await using _screen = await show(
      <ThreadLoadFailedState message="Sign-in was refused." onRetry={retry} />,
    );
    await expect.element(page.getByText("Sign-in was refused.")).toBeVisible();
    expect(page.getByText(/is offline/).query()).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Retry now" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("offers no retry for a computer this app is not connected to", async () => {
    await using _screen = await show(<UnreachableEnvironmentState />);
    await expect.element(page.getByText(/this app is not connected to/)).toBeVisible();
    expect(page.getByRole("button", { name: "Retry now" }).query()).toBeNull();
    await expect.element(page.getByText("Go home")).toBeVisible();
  });
});
