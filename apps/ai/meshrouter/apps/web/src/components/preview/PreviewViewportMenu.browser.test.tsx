import type { PreviewViewportSetting } from "@meshrouter/contracts/preview";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { Button } from "~/components/ui/button";
import { Menu, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { render } from "../../../test/render";
import { PreviewViewportMenu } from "./PreviewViewportMenu";

function Harness({ onCustom }: { readonly onCustom: () => void }) {
  const [viewport, setViewport] = useState<PreviewViewportSetting>({ _tag: "fill" });
  return (
    <>
      <Menu>
        <MenuTrigger render={<Button>Open</Button>} />
        <MenuPopup>
          <PreviewViewportMenu
            disabled={false}
            viewport={viewport}
            onChange={setViewport}
            onCustom={onCustom}
          />
        </MenuPopup>
      </Menu>
      <output aria-label="Saved viewport">{JSON.stringify(viewport)}</output>
    </>
  );
}

it("changes the size in one click, checks the current one and rotates it in place", async () => {
  const onCustom = vi.fn();
  await using screen = await render(<Harness onCustom={onCustom} />);
  const choose = async (role: "menuitemradio" | "menuitem", name: string | RegExp) => {
    await screen.getByRole("button", { name: "Open" }).click();
    await page.getByRole("menuitem", { name: "Viewport" }).click();
    await page.getByRole(role, { name }).click();
    await expect.element(page.getByRole("menuitem", { name: "Viewport" })).not.toBeInTheDocument();
  };
  const saved = screen.getByRole("status", { name: "Saved viewport" });
  await choose("menuitemradio", "1200 × 800");
  await expect.element(saved).toHaveTextContent('{"_tag":"freeform","width":1200,"height":800}');
  await choose("menuitemradio", /^iPhone 12 Pro/);
  await choose("menuitem", "Rotate");
  await expect.element(saved).toMatchTextContent(/"width":844,"height":390,.*"iphone-12-pro"/);

  await screen.getByRole("button", { name: "Open" }).click();
  await page.getByRole("menuitem", { name: "Viewport" }).click();
  await expect
    .element(page.getByRole("menuitemradio", { name: "iPhone 12 Pro 390 × 844" }))
    .toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: /^Custom size/ }).click();
  expect(onCustom).toHaveBeenCalledOnce();
});

it("keeps a desktop row's own size when the page is rotated", async () => {
  await using screen = await render(<Harness onCustom={() => {}} />);
  const openViewport = async () => {
    await screen.getByRole("button", { name: "Open" }).click();
    await page.getByRole("menuitem", { name: "Viewport" }).click();
  };
  await openViewport();
  await page.getByRole("menuitemradio", { name: "1200 × 800" }).click();
  await openViewport();
  await page.getByRole("menuitem", { name: "Rotate" }).click();
  await openViewport();
  await expect
    .element(page.getByRole("menuitemradio", { name: "1200 × 800" }))
    .toHaveAttribute("aria-checked", "true");
});
