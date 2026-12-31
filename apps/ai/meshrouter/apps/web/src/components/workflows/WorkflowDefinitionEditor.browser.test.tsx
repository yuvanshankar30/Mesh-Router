/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the whole app is mounted; the connection and the sign-in gate are stood in */
import { WS_METHODS } from "@meshrouter/contracts/rpc";
import type { WorkflowDefinitionFiles } from "@meshrouter/contracts/workflow";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/components/workflows/WorkflowDefinitionEditor";
import "~/index.css";
import * as primaryAuth from "~/environments/primary/auth";
import { answerRpc, installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { act } from "../../../test/render";

vi.mock("~/environments/primary/auth", { spy: true });
vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("Back from a deleted file does not open it again as a new one", async () => {
  await page.viewport(1440, 900);
  let files: WorkflowDefinitionFiles["files"] = [
    { name: "gone.ts", source: "export {};\n", workflows: [], problems: [] },
  ];
  using _environment = installFakeEnvironment([], {
    capabilities: { workflows: true },
    settings: { workflowsEnabled: true },
  });
  using _gate = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  using _read = answerRpc(WS_METHODS.workflowsGetDefinition, () =>
    Effect.sync((): WorkflowDefinitionFiles => ({
      directory: "/home/user/workflows",
      single: false,
      files,
      problems: [],
      revision: 1,
      problem: null,
    })),
  );
  using _delete = answerRpc(WS_METHODS.workflowsDeleteDefinition, () =>
    Effect.sync(() => {
      files = [];
      return { changed: true, problems: [] };
    }),
  );
  await using app = await openApp("/workflows?definitions=true");
  await userEvent.click(page.getByRole("button", { name: /gone\.ts/ }).first());
  await vi.waitFor(() =>
    expect(app.router.state.location.search).toMatchObject({ file: "gone.ts" }),
  );
  await userEvent.click(page.getByRole("button", { name: "Delete", exact: true }));
  await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
  await vi.waitFor(() => expect(app.router.state.location.search).not.toHaveProperty("file"));

  await act(() => app.router.history.back());
  await vi.waitFor(() => expect(app.router.state.location.pathname).toBe("/workflows"));
  expect(app.router.state.location.search).not.toHaveProperty("file");
  expect(page.getByText("Unsaved changes").query()).toBeNull();
});
