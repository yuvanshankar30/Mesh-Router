import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { FirstRunGate } from "./FirstRunGate";

it("keeps the start screen until it is known whether setup or the app opens", async () => {
  await using screen = await render(
    <FirstRunGate enabled hostedStatic={false}>
      <p>The app</p>
    </FirstRunGate>,
  );
  await expect.element(page.getByText("The app")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("img", { name: "MeshRouter" })).toBeInTheDocument();
  expect(screen.container.querySelector("#boot-shell")).not.toBeNull();
});
