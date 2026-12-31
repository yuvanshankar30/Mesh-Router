/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the hook in node: its commands and dialogs are native, the hook is the real one */
import { EnvironmentId, NodeId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { JobStopTarget } from "@meshrouter/client-runtime/state/job-tree";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  alert: vi.fn(),
  stopWorkflow: vi.fn(),
  interruptTurn: vi.fn(),
  canStopWorkflow: true,
  canInterrupt: true,
  serverStopsWholeJob: true,
}));

vi.mock("@effect/atom-react", async () => {
  const { createContext } = await import("react");
  return {
    RegistryContext: createContext(null),
    useAtomValue: (atom: { readonly value: unknown }) => atom.value,
  };
});
vi.mock("../../components/ui/Dialog", () => ({
  confirm: mocks.confirm,
  alert: mocks.alert,
}));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({
    environment: { capabilities: { wholeJobStop: mocks.serverStopsWholeJob } },
  }),
}));
vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: {
    stopWorkflow: {
      label: "stopWorkflow",
      permissionAtom: () => ({ value: mocks.canStopWorkflow }),
    },
  },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => mocks.canInterrupt,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: {},
  threadEnvironment: { interruptTurn: { label: "interruptTurn" } },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly label?: string }) =>
    command.label === "stopWorkflow" ? mocks.stopWorkflow : mocks.interruptTurn,
}));

import { useJobStop } from "./useJobStop";

type ConfirmRequest = {
  readonly title: string;
  readonly message: string;
  readonly confirmText: string;
  readonly destructive?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel?: () => void;
};

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-lead");
const subagentId = NodeId.make("node-1");
const target: JobStopTarget = {
  kind: "workflow",
  environmentId,
  input: { threadId, subagentId },
};

let root: Root;
const latest: { current: ReturnType<typeof useJobStop> | null } = { current: null };
const keep = (stop: ReturnType<typeof useJobStop>) => {
  latest.current = stop;
};

function Probe() {
  keep(
    useJobStop({
      environmentId,
      targets: [target],
      unstoppable: 0,
      wholeJob: true,
    }),
  );
  return null;
}

function renderStop() {
  act(() => root.render(<Probe />));
  return {
    get onPress() {
      return latest.current!.onPress;
    },
    get stopping() {
      return latest.current!.stopping;
    },
  };
}

function confirmation() {
  return mocks.confirm.mock.calls[0]![0] as ConfirmRequest;
}

const flush = async (run: () => void) => {
  await act(async () => {
    run();
    for (let tick = 0; tick < 5; tick++) await Promise.resolve();
  });
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.confirm.mockReset();
  mocks.alert.mockReset();
  mocks.stopWorkflow.mockReset().mockResolvedValue({ _tag: "Success" });
  mocks.interruptTurn.mockReset().mockResolvedValue({ _tag: "Success" });
  root = createRoot(document.createElement("div"));
  latest.current = null;
});

afterEach(() => {
  act(() => root.unmount());
});

it("asks before stopping the whole job", () => {
  const stop = renderStop();
  act(() => stop.onPress());
  expect(mocks.confirm).toHaveBeenCalledOnce();
  expect(confirmation()).toMatchObject({
    title: "Stop the whole job?",
    confirmText: "Stop",
    destructive: true,
  });
  expect(mocks.stopWorkflow).not.toHaveBeenCalled();
  expect(mocks.alert).not.toHaveBeenCalled();
});

it("stops nothing when the confirmation is cancelled", () => {
  const stop = renderStop();
  act(() => stop.onPress());
  act(() => confirmation().onCancel?.());
  expect(mocks.stopWorkflow).not.toHaveBeenCalled();
  expect(mocks.interruptTurn).not.toHaveBeenCalled();
  expect(mocks.alert).not.toHaveBeenCalled();
});

it("stops the whole job once when confirmed", async () => {
  const stop = renderStop();
  act(() => stop.onPress());
  await flush(() => confirmation().onConfirm());
  expect(mocks.stopWorkflow).toHaveBeenCalledOnce();
  expect(mocks.stopWorkflow).toHaveBeenCalledWith({
    environmentId,
    input: { threadId, subagentId },
  });
  expect(mocks.interruptTurn).not.toHaveBeenCalled();
  expect(mocks.alert).not.toHaveBeenCalled();
  expect(stop.stopping).toBe(false);
});

it("shows a failure to stop the job", async () => {
  mocks.stopWorkflow.mockResolvedValue({ _tag: "Failure" });
  const stop = renderStop();
  act(() => stop.onPress());
  await flush(() => confirmation().onConfirm());
  expect(mocks.alert).toHaveBeenCalledExactlyOnceWith("Could not stop the job");
  expect(stop.stopping).toBe(false);
});
