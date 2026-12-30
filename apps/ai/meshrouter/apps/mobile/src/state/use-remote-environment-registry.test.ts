/* oxlint-disable t3code/no-mock-soup-in-tests -- pairing asks the app registry; its modules cannot load in node */
import { expect, it, vi } from "vite-plus/test";

import { pairEnvironment } from "./use-remote-environment-registry";

const mocks = vi.hoisted(() => ({ listed: false }));
vi.mock("gt-react-native", () => ({
  getMessages: async () => (text: string) => text,
  useMessages: () => (text: string) => text,
  msg: (text: string) => text,
}));
vi.mock("@t3tools/client-runtime/connection", () => ({
  isGateTarget: (target: { readonly gate: boolean }) => target.gate,
}));
vi.mock("@t3tools/client-runtime/state/runtime", async () => {
  const AsyncResult = await import("effect/reactivity/AsyncResult");
  return { runAtomCommand: async () => AsyncResult.success("computer-1") };
});
vi.mock("../connection/catalog", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make(() => ({
        isReady: true,
        entries: new Map([["computer-1", { target: { gate: mocks.listed } }]]),
      })),
    },
  };
});
vi.mock("../connection/onboarding", () => ({ connectPairingUrl: {} }));
vi.mock("../components/ui/Dialog", () => ({}));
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

it("says so instead of reporting a pairing that saved nothing", async () => {
  mocks.listed = true;
  await expect(pairEnvironment("http://desk.example.test/pair#token=one")).resolves.toEqual({
    ok: false,
    error: "That computer is already connected through your website.",
  });
});
