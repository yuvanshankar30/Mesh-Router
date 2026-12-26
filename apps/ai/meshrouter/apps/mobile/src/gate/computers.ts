import { makeGateRegistrations } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import { AppState } from "react-native";

import { appAtomRegistry } from "../state/atom-registry";
import {
  GATE_ORIGIN,
  gateSessionAtom,
  gateSignOutsAtom,
  readKnownComputers,
  writeKnownComputers,
} from "./session";

const POLL_MS = 15_000;

/** Ids of the listed computers that are off, joined by commas; one string, so equal lists compare equal. */
export const offlineComputersAtom = Atom.make("").pipe(Atom.keepAlive);

const cameOnlineListeners = new Set<() => void>();

export function onComputerCameOnline(listener: () => void): () => void {
  cameOnlineListeners.add(listener);
  return () => void cameOnlineListeners.delete(listener);
}

/** Calls `tick` now, every poll interval while the app is open, on return to it, and after sign-in. */
function installPolling(tick: () => void): () => void {
  const poll = () => {
    if (AppState.currentState === "background") return;
    if (appAtomRegistry.get(gateSessionAtom).state !== "signed-out") tick();
  };
  poll();
  const timer = setInterval(poll, POLL_MS);
  const appState = AppState.addEventListener("change", poll);
  const session = appAtomRegistry.subscribe(gateSessionAtom, ({ state }) => {
    poll();
    // Connections the gate refused while signed out should not sit out their retry backoff.
    if (state === "signed-in") for (const listener of cameOnlineListeners) listener();
  });
  return () => {
    clearInterval(timer);
    appState.remove();
    session();
  };
}

const pollTicks = Stream.callback<void>(
  (queue) =>
    Effect.acquireRelease(
      Effect.sync(() => installPolling(() => Queue.offerUnsafe(queue, undefined))),
      (release) => Effect.sync(release),
    ).pipe(Effect.asVoid),
  { bufferSize: 1, strategy: "sliding" },
);

const signOuts = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      Queue.offerUnsafe(queue, undefined);
      return appAtomRegistry.subscribe(gateSignOutsAtom, () => {
        Queue.offerUnsafe(queue, undefined);
      });
    }),
    (unsubscribe) => Effect.sync(unsubscribe),
  ).pipe(Effect.asVoid),
);

/** Each emission is the full set of computers. Starts over, with none, after a sign-out. */
export const gateRegistrations = signOuts.pipe(
  Stream.switchMap(() =>
    makeGateRegistrations({
      origin: GATE_ORIGIN,
      ticks: pollTicks,
      read: readKnownComputers,
      write: writeKnownComputers,
      onPolled: (offline) => appAtomRegistry.set(offlineComputersAtom, offline.join()),
      onCameOnline: () => {
        for (const listener of cameOnlineListeners) listener();
      },
    }),
  ),
);
