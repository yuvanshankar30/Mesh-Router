import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { installFakeEnvironment } from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { getClientSettings, updateClientSettings } from "../../hooks/useSettings";

it("changes the language of the app, each named in itself", async () => {
  await page.viewport(1280, 900);
  await using _language = {
    [Symbol.asyncDispose]: () => updateClientSettings({ language: "en" }),
  };
  using _environment = installFakeEnvironment([]);
  await using _app = await openApp("/settings");
  const language = page.getByRole("combobox", { name: "Language" });
  await expect.element(language).toHaveTextContent("English");

  await userEvent.click(language);
  await expect.element(page.getByRole("option", { name: "System default" })).toBeVisible();
  await userEvent.click(page.getByRole("option", { name: "Deutsch" }));
  await vi.waitFor(() => expect(getClientSettings().language).toBe("de"));
  await expect.element(language).toHaveTextContent("Deutsch");
});
