/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real transcriber in node; the website and the recording are stood in */
import { expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../state/atom-registry";
import { gateSessionAtom } from "../../gate/session";
import { gateTranscriber } from "./gateTranscriber";

const mocks = vi.hoisted(() => ({ gateFetch: vi.fn<typeof fetch>() }));
vi.mock("../../gate/session", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    GATE_ORIGIN: "https://gate.test",
    gateFetch: mocks.gateFetch,
    gateSessionAtom: Atom.make({ state: "signed-out" }).pipe(Atom.keepAlive),
  };
});
vi.mock("expo-file-system", () => ({
  File: class {
    bytes = async () => new Uint8Array([1]);
  },
}));
vi.mock("gt-react-native", () => ({ msg: (text: string) => text }));

it("sends nothing to any website while signed out", async () => {
  appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
  const signal = new AbortController().signal;
  const needsKey = {
    code: "not-set-up",
    message: "Add a Groq key in Settings > Voice, or use speech on this iPhone.",
  };
  await expect(gateTranscriber.check?.({ signal })).rejects.toMatchObject(needsKey);
  const prepared = await gateTranscriber.prepare({ signal });
  await expect(prepared.transcribe("file:///a.m4a", { signal })).rejects.toMatchObject(needsKey);
  expect(mocks.gateFetch).not.toHaveBeenCalled();
});
