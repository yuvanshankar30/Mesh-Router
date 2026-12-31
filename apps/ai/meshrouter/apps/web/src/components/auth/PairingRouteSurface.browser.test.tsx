import { ListedComputerError } from "@meshrouter/client-runtime/connection";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import type { AuthSessionState } from "@meshrouter/contracts/auth";

import { act, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  connect: vi.fn(),
  submit: vi.fn((_token: string) => Promise.resolve()),
}));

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

it("sends a link's pairing token only after the user confirms the computer", async () => {
  state.connect.mockReset();
  state.connect.mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(<HostedPairingRouteSurface />);

  await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
  expect(state.connect).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Add computer" }).click();
  await vi.waitFor(() =>
    expect(state.connect).toHaveBeenCalledExactlyOnceWith({
      host: "backend.example.com",
      pairingCode: "one-time",
    }),
  );
});

it("asks before the link takes over a computer the website lists", async () => {
  const environmentId = EnvironmentId.make("desk");
  const listed = AsyncResult.failure(
    Cause.fail(
      new ListedComputerError({
        environmentId,
        detail: "",
        i18nMessage: [
          "Desk is already connected through your website.",
          "Connect to it directly at https://backend.example.com instead?",
        ],
      }),
    ),
  );
  const link = { host: "backend.example.com", pairingCode: "one-time" };
  state.connect.mockReset();
  state.connect.mockResolvedValue(listed);
  await using screen = await render(<HostedPairingRouteSurface />);
  const question = page.getByRole("alertdialog", {
    name: "Connect to it directly at https://backend.example.com instead?",
  });

  await screen.getByRole("button", { name: "Add computer" }).click();
  await expect
    .element(question.getByText("Desk is already connected through your website."))
    .toBeVisible();
  await question.getByRole("button", { name: "Cancel" }).click();
  // The code is not spent, so the page offers the link again.
  await expect.element(screen.getByRole("button", { name: "Add computer" })).toBeVisible();
  expect(state.connect.mock.calls).toEqual([[link]]);

  await screen.getByRole("button", { name: "Add computer" }).click();
  state.connect.mockResolvedValue(AsyncResult.success(environmentId));
  await question.getByRole("button", { name: "Connect directly" }).click();
  await expect.element(screen.getByRole("button", { name: "Open app" })).toBeVisible();
  expect(state.connect.mock.calls.at(-1)).toEqual([{ ...link, replaceListed: environmentId }]);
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

it("keeps checking the newer link when an older one is refused", async () => {
  let refuseOld = (_error: Error) => {};
  let refuseNew = (_error: Error) => {};
  state.submit.mockReset();
  state.submit
    .mockImplementationOnce(() => new Promise((_resolve, reject) => (refuseOld = reject)))
    .mockImplementationOnce(() => new Promise((_resolve, reject) => (refuseNew = reject)));
  await using screen = await render(
    <PairingRouteSurface
      auth={{ bootstrapMethods: ["one-time-token"] } as unknown as AuthSessionState["auth"]}
      onAuthenticated={vi.fn()}
    />,
  );
  window.location.hash = "token=OLDTOKEN1";
  await vi.waitFor(() => expect(state.submit).toHaveBeenCalledTimes(1));
  window.location.hash = "token=NEWTOKEN2";
  await vi.waitFor(() => expect(state.submit).toHaveBeenCalledTimes(2));

  await act(() => refuseOld(new Error("Old link refused")));
  await expect.element(screen.getByRole("button", { name: "Pairing..." })).toBeVisible();
  expect(screen.getByText("Old link refused").query()).toBeNull();

  refuseNew(new Error("New link refused"));
  await expect.element(screen.getByText("New link refused")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Continue" })).toBeVisible();
});
