import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { offlineComputerNamesAtom, offlineComputersAtom, listedComputersAtom } from "../computers";
import { SavedChatsNote } from "./SavedChatsNote";
import { run } from "./sync";

it("shows a note when the gate cannot read the saved list", async () => {
  vi.spyOn(window, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
  appAtomRegistry.set(listedComputersAtom, "mac");
  appAtomRegistry.set(offlineComputersAtom, "mac");
  appAtomRegistry.set(offlineComputerNamesAtom, "Studio Mac");
  await using screen = await render(
    <AppAtomRegistryProvider>
      <SavedChatsNote />
    </AppAtomRegistryProvider>,
  );
  const note = screen.getByText("Saved chats from Studio Mac are unavailable right now.", {
    exact: false,
  });
  await expect.element(note).not.toBeInTheDocument();
  await run();
  await expect.element(note).toBeVisible();
});
