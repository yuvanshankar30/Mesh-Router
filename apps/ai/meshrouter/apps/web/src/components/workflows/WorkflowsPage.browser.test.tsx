/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real button and empty state; the computers, their rights and saving are stood in */
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { describe, expect, it, vi } from "vite-plus/test";
import { page as browserPage, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { WorkflowsEmpty } from "./WorkflowsEmpty";
import { WorkflowsTurnOn } from "./WorkflowsPage";

const state = vi.hoisted(() => ({
  writable: new Set<string>(),
  managedBy: null as string | null,
  update: vi.fn(),
  toast: vi.fn(),
}));
const computers = [
  { id: EnvironmentId.make("desk"), label: "Desk" },
  { id: EnvironmentId.make("studio"), label: "A studio computer with a very long name indeed" },
];

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: computers.map(({ id, label }) => ({
      environmentId: id,
      label,
      serverConfig: {
        managedPolicy:
          state.managedBy === null
            ? undefined
            : { organization: state.managedBy, lockedSettings: ["workflowsEnabled"] },
      },
    })),
  })) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentsWithScope: (() => state.writable) as never,
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: (() => state.update) as never,
}));
vi.mock(import("../ui/toast"), async (original) => ({
  ...(await original()),
  toastManager: { add: state.toast } as never,
}));
vi.mock(import("@meshrouter/contracts/managedPolicy"), async (original) => ({
  ...(await original()),
  isManagedSettingPath: (() => state.managedBy !== null) as never,
}));

const show = (...ids: ReadonlyArray<string>) =>
  render(
    <div className="flex h-96 flex-col">
      <WorkflowsEmpty title="Workflows are off" description="They are turned off on this server.">
        <WorkflowsTurnOn environmentIds={ids.map((id) => EnvironmentId.make(id))} />
      </WorkflowsEmpty>
    </div>,
    { router: false },
  );
const button = () => browserPage.getByRole("button", { name: "Turn on" });

/** Both computers writable and unmanaged, and saving works. */
function fresh() {
  state.writable = new Set(["desk", "studio"]);
  state.managedBy = null;
  state.update.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.toast.mockReset();
}

describe("workflows that are off", () => {
  it("turns them on for that computer, once", async () => {
    fresh();
    await using screen = await show("desk");
    await expect.element(screen.getByText("Desk")).not.toBeInTheDocument();
    await userEvent.click(button());
    expect(state.update).toHaveBeenCalledExactlyOnceWith({
      environmentId: "desk",
      input: { patch: { workflowsEnabled: true } },
    });
    await expect.element(button()).toBeDisabled();
  });

  it("says so and stays off when saving fails", async () => {
    fresh();
    state.update.mockResolvedValue(AsyncResult.failure(Cause.fail(new Error("Disk is full."))));
    await using _screen = await show("desk");
    await userEvent.click(button());
    await vi.waitFor(() => expect(state.toast).toHaveBeenCalledOnce());
    expect(state.toast.mock.calls[0]![0]).toMatchObject({
      type: "error",
      title: "Could not turn on workflows",
      description: "Disk is full.",
    });
    await expect.element(button()).toBeEnabled();
  });

  it("names each computer when there is more than one", async () => {
    fresh();
    await using screen = await show("desk", "studio");
    await expect.element(screen.getByText("Desk")).toBeVisible();
    await expect.element(screen.getByText(computers[1]!.label)).toBeVisible();
    expect(button().elements()).toHaveLength(2);
  });

  it("offers no button without the right to change settings", async () => {
    fresh();
    state.writable = new Set();
    await using screen = await show("desk");
    await expect
      .element(screen.getByText("Ask the person who runs this computer to turn them on."))
      .toBeVisible();
    await expect.element(button()).not.toBeInTheDocument();
  });

  it("names who manages the setting", async () => {
    fresh();
    state.managedBy = "Example Org";
    await using screen = await show("desk");
    await expect.element(screen.getByText("Managed by Example Org.")).toBeVisible();
    await expect.element(button()).not.toBeInTheDocument();
  });
});
