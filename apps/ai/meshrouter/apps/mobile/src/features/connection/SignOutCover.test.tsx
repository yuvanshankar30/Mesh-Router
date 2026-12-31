/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real cover over atoms the test sets; the phone, the artwork and the gate are stood in */
import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({ website: true, artwork: async () => {} }));

vi.mock("react-native", () => ({
  StyleSheet: { absoluteFill: {} },
  View: ({ className }: { className: string }) => <div className={className} />,
}));
vi.mock("../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: "dark" }),
}));
vi.mock("../../components/ui/WelcomeIntro", () => ({ preloadWelcomeArt: () => harness.artwork() }));
vi.mock("../../gate/session", async () => {
  const { make } = await import("effect/reactivity/Atom");
  return {
    gateSessionAtom: make({ state: "signed-in" }),
    removalAtom: make(null),
    hasWebsiteComputers: () => harness.website,
  };
});
vi.mock("../../gate/directComputers", async () => {
  const { make } = await import("effect/reactivity/Atom");
  return { hasDirectComputerAtom: make(false) };
});

import { hasDirectComputerAtom } from "../../gate/directComputers";
import { gateSessionAtom, removalAtom } from "../../gate/session";
import { SignOutCover, uncoverSignOut } from "./SignOutCover";

type Writable = Atom.Writable<unknown>;
let registry: AtomRegistry.AtomRegistry;
let root: Root;
let page: HTMLElement;

const set = (session: string, removing = false) =>
  act(async () => {
    registry.set(gateSessionAtom as unknown as Writable, { state: session });
    registry.set(removalAtom as unknown as Writable, removing ? {} : null);
  });
const covered = () => page.querySelector("[class*='#191919']") !== null;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  harness.website = true;
  harness.artwork = async () => {};
  registry = AtomRegistry.make();
  page = document.createElement("div");
  root = createRoot(page);
  await act(async () =>
    root.render(
      <RegistryContext value={registry}>
        <SignOutCover />
      </RegistryContext>,
    ),
  );
  expect(covered()).toBe(false);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("covers a sign-out until Welcome is on the screen", async () => {
  await set("unknown", true);
  expect(covered()).toBe(true);
  // However long the removal takes.
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(covered()).toBe(true);
  harness.website = false;
  await set("signed-out");
  expect(covered()).toBe(true);
  await act(async () => uncoverSignOut());
  expect(covered()).toBe(false);
});

it("covers a session that ended until Welcome has its artwork", async () => {
  const artwork = Promise.withResolvers<void>();
  harness.artwork = () => artwork.promise;
  await set("signed-out");
  await act(async () => uncoverSignOut());
  expect(covered()).toBe(true);
  await act(async () => artwork.resolve());
  expect(covered()).toBe(false);
});

it("goes when Welcome never comes, and at once for an app that stays open", async () => {
  await set("signed-out");
  await act(() => vi.advanceTimersByTimeAsync(4_000));
  expect(covered()).toBe(false);

  await set("signed-in");
  await set("unknown", true);
  await set("signed-in");
  expect(covered()).toBe(false);

  await act(async () => registry.set(hasDirectComputerAtom as unknown as Writable, true));
  await set("unknown", true);
  expect(covered()).toBe(true);
  harness.website = false;
  await set("signed-out");
  expect(covered()).toBe(false);
});
