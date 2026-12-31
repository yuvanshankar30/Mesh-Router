/* oxlint-disable t3code/no-mock-soup-in-tests -- pairing asks the app registry; its modules cannot load in node */
import { ListedComputerError } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

import type { ConfirmDialogRequest } from "../components/ui/Dialog.types";
import { pairEnvironment } from "./use-remote-environment-registry";

const mocks = vi.hoisted(() => ({
  pair: vi.fn<(input: { readonly replaceListed?: string }) => unknown>(),
  confirm: vi.fn<(request: ConfirmDialogRequest) => void>(),
}));
vi.mock("gt-react-native", () => ({
  getMessages: async () => (text: string) => text,
  useMessages: () => (text: string) => text,
  msg: (text: string) => text,
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  runAtomCommand: async (_registry: unknown, _command: unknown, input: never) => mocks.pair(input),
}));
vi.mock("../connection/catalog", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make(() => ({ isReady: true, entries: new Map() })),
    },
  };
});
vi.mock("../connection/onboarding", () => ({ connectPairingUrl: {} }));
vi.mock("../components/ui/Dialog", () => ({ confirm: mocks.confirm }));
vi.mock("../features/cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("../features/connection/useConnectionController", () => ({}));
vi.mock("../features/connection/useRetryEnvironment", () => ({}));
vi.mock("../features/layout/account-presentation", () => ({ openAccount: () => {} }));
vi.mock("./presentation", () => ({ environmentPresentations: {} }));
vi.mock("./workspace", () => ({}));
vi.mock("./session", () => ({ environmentSession: {} }));
vi.mock("./server", () => ({ serverEnvironment: {} }));
vi.mock("./relay", () => ({}));
vi.mock("./remote-environment-projections", () => ({
  createRemoteEnvironmentProjectionAtoms: () => ({}),
  createSavedEnvironmentLabelsAtom: () => ({}),
}));

const pairingUrl = "http://desk.example.test/pair#token=one";
const environmentId = EnvironmentId.make("computer-1");
const listed = () =>
  AsyncResult.failure(
    Cause.fail(
      new ListedComputerError({
        environmentId,
        detail: "",
        i18nMessage: ["Desk is already connected through your website.", "Connect to it directly?"],
      }),
    ),
  );

it("takes over a computer the website lists once the person says yes", async () => {
  mocks.pair.mockReset();
  mocks.pair.mockReturnValueOnce(listed()).mockReturnValueOnce(AsyncResult.success(environmentId));
  mocks.confirm.mockReset().mockImplementation((request) => request.onConfirm());
  await expect(pairEnvironment(pairingUrl)).resolves.toEqual({ ok: true, error: null });
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      title: "Desk is already connected through your website.",
      message: "Connect to it directly?",
      confirmText: "Connect directly",
    }),
  );
  expect(mocks.pair.mock.calls).toEqual([
    [{ pairingUrl }],
    [{ pairingUrl, replaceListed: environmentId }],
  ]);
});

it("leaves it with the website after a no, without calling that a failure", async () => {
  mocks.pair.mockReset().mockReturnValue(listed());
  mocks.confirm.mockReset().mockImplementation((request) => request.onCancel?.());
  await expect(pairEnvironment(pairingUrl)).resolves.toEqual({ ok: false, error: null });
  expect(mocks.pair).toHaveBeenCalledExactlyOnceWith({ pairingUrl });
});
