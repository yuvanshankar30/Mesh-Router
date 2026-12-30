import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

import type { AuthSessionState } from "@t3tools/contracts/auth";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ connect: vi.fn(), submit: vi.fn(() => Promise.resolve()) }));

vi.mock("../../connection/onboarding", () => ({ connectPairing: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.connect }));
vi.mock("../../environments/primary", () => {
  const peek = () => new URLSearchParams(window.location.hash.slice(1)).get("token");
  const strip = () => window.history.replaceState(null, "", window.location.pathname);
  return {
    peekPairingTokenFromUrl: peek,
    stripPairingTokenFromUrl: strip,
    takePairingTokenFromUrl: () => {
      const token = peek();
      if (token) strip();
      return token;
    },
    submitServerAuthCredential: state.submit,
  };
});
vi.mock("../../hostedPairing", () => ({
  readHostedPairingRequest: () => ({ host: "backend.example.com", token: "one-time", label: "" }),
}));

import { HostedPairingRouteSurface, PairingRouteSurface } from "./PairingRouteSurface";

it("sends a link's pairing token only after the user confirms the backend", async () => {
  state.connect.mockReset();
  state.connect.mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(<HostedPairingRouteSurface />);

  await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
  expect(state.connect).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Add backend" }).click();
  await vi.waitFor(() =>
    expect(state.connect).toHaveBeenCalledExactlyOnceWith({
      host: "backend.example.com",
      pairingCode: "one-time",
    }),
  );
});

it("pairs with a link pasted over the open page", async () => {
  state.submit.mockClear();
  const onAuthenticated = vi.fn();
  await using screen = await render(
    <PairingRouteSurface
      auth={{ bootstrapMethods: ["one-time-token"] } as unknown as AuthSessionState["auth"]}
      onAuthenticated={onAuthenticated}
    />,
  );
  await expect.element(screen.getByRole("button", { name: "Continue" })).toBeVisible();
  expect(state.submit).not.toHaveBeenCalled();

  // Only the part after "#" changes, as when a link is pasted into the address bar.
  window.location.hash = "token=PASTEDTOKEN1";
  await vi.waitFor(() => expect(state.submit).toHaveBeenCalledExactlyOnceWith("PASTEDTOKEN1"));
  await vi.waitFor(() => expect(onAuthenticated).toHaveBeenCalledOnce());
  expect(window.location.hash).toBe("");
});
