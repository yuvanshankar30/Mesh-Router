import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { unseenComputersAtom } from "./computers";
import { MissingComputers } from "./UnseenComputers";

const computer = (label: string, phase: "error" | "connected", error: string | null) => ({
  environmentId: EnvironmentId.make(label),
  label,
  entry: { enabled: true },
  connection: { phase, error, traceId: null },
});

it("names each computer whose chats are missing, and says why", async () => {
  const refused = "Wrong or expired gate key for Garage.";
  appAtomRegistry.set(unseenComputersAtom, "Studio\nWorkshop");
  await using screen = await render(
    <AppAtomRegistryProvider>
      <MissingComputers
        environments={[computer("Garage", "error", refused), computer("Office", "connected", null)]}
      />
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByText("Studio is offline")).toBeVisible();
  await expect.element(screen.getByText("Workshop is offline")).toBeVisible();
  await expect.element(screen.getByText(refused)).toBeVisible();
  expect(screen.getByText("Office").query()).toBeNull();
});
