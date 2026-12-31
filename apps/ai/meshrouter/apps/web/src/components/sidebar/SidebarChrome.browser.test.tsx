import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarAccountMenu } from "./SidebarChrome";

it.each([true, false])(
  "offers to connect a phone only where a computer serves the page (%s)",
  async (hasOwnComputer) => {
    await using _screen = await render(
      <SidebarProvider>
        <SidebarAccountMenu hasOwnComputer={hasOwnComputer} onOpenWrapped={() => {}} />
      </SidebarProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Account" }));
    await expect.element(page.getByRole("menuitem", { name: "Computers" })).toBeVisible();
    expect(page.getByRole("menuitem", { name: "Connect a phone" }).query() !== null).toBe(
      hasOwnComputer,
    );
  },
);
