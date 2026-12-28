import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { offlineComputerNamesAtom, offlineComputersAtom } from "../computers";
import { SavedChatsNote } from "./SavedChatsNote";
import { run } from "./sync";

it("says where to find the saved chats of a computer that is off, without a Firebase user", async () => {
  vi.spyOn(window, "fetch").mockResolvedValue(
    Response.json({ firebase: { apiKey: "none", projectId: "demo-meshrouter" } }),
  );
  appAtomRegistry.set(offlineComputersAtom, "mac");
  appAtomRegistry.set(offlineComputerNamesAtom, "Studio Mac");
  await using screen = await render(
    <AppAtomRegistryProvider>
      <SavedChatsNote />
    </AppAtomRegistryProvider>,
  );
  const note = screen.getByText("Saved chats from Studio Mac don't show here.", { exact: false });
  await expect.element(note).not.toBeInTheDocument();
  await run();
  await expect.element(note).toBeVisible();
});
