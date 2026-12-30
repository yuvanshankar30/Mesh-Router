import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { showBootError } from "./bootError";

it("says the website can't be reached, and offers another try instead of an investigation", async () => {
  const shell = document.createElement("div");
  shell.id = "boot-shell";
  document.body.append(shell);
  using _shell = { [Symbol.dispose]: () => shell.remove() };
  using _console = vi.spyOn(console, "error").mockImplementation(() => {});

  showBootError(Object.assign(new Error("The gate did not answer."), { name: "GateUnreachable" }));
  await expect.element(page.getByRole("heading", { name: "Can't reach MeshRouter" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(shell.textContent).not.toContain("investigate");

  showBootError(new Error("Something else"));
  await expect
    .element(page.getByRole("heading", { name: "MeshRouter failed to start" }))
    .toBeVisible();
  expect(shell.textContent).toContain("investigate");
});
