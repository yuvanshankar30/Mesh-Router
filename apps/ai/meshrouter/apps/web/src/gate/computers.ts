import {
  GATE_POLL_MS,
  gatePollPace,
  makeGateRegistrations,
} from "@meshrouter/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { onSocketClosed } from "./session";

const STORAGE_KEY = "meshrouter:computers";

/** How many computers can be registered; null until the gate has first answered. */
export const knownComputerCountAtom = Atom.make<number | null>(null).pipe(Atom.keepAlive);

/** All ids from the last successful poll, including never-connected computers. */
export const listedComputersAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);

/** Ids of the listed computers that are off, joined by commas; one string, so equal lists compare equal. */
export const offlineComputersAtom = Atom.make("").pipe(Atom.keepAlive);

/** Names of the listed computers that are off, one per line. */
export const offlineComputerNamesAtom = Atom.make("").pipe(Atom.keepAlive);

/** Names of the computers that are off and that this browser cannot list yet, one per line. */
export const unseenComputersAtom = Atom.make("").pipe(Atom.keepAlive);

const cameOnlineListeners = new Set<() => void>();

export function onComputerCameOnline(listener: () => void): () => void {
  cameOnlineListeners.add(listener);
  return () => void cameOnlineListeners.delete(listener);
}

const pace = gatePollPace();

/**
 * A tick now, on a return without a fresh answer, on reconnect or a closed socket, and from a timer
 * while visible, less often when every computer is on.
 */
const pollTicks = Stream.callback<void>(
  (queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const tick = () => void Queue.offerUnsafe(queue, undefined);
        const tickIfVisible = () => {
          if (document.visibilityState === "visible") tick();
        };
        const tickOnReturn = () => {
          if (!pace.fresh(Date.now())) tickIfVisible();
        };
        tick();
        const timer = window.setInterval(() => {
          if (pace.due(Date.now())) tickIfVisible();
        }, GATE_POLL_MS);
        window.addEventListener("focus", tickOnReturn);
        window.addEventListener("online", tick);
        document.addEventListener("visibilitychange", tickOnReturn);
        const unsubscribe = onSocketClosed(tick);
        return () => {
          window.clearInterval(timer);
          window.removeEventListener("focus", tickOnReturn);
          window.removeEventListener("online", tick);
          document.removeEventListener("visibilitychange", tickOnReturn);
          unsubscribe();
        };
      }),
      (release) => Effect.sync(release),
    ).pipe(Effect.asVoid),
  { bufferSize: 1, strategy: "sliding" },
);

/** Each emission is the full set of computers the connection registry should hold. */
export const gateRegistrations = Stream.suspend(() =>
  makeGateRegistrations({
    origin: window.location.origin,
    ticks: pollTicks,
    read: () => window.localStorage.getItem(STORAGE_KEY),
    write: (known) => {
      try {
        window.localStorage.setItem(STORAGE_KEY, known);
      } catch {
        // Storage can be blocked. Offline computers are then forgotten on reload.
      }
    },
    onPolled: (offline, known, unseen, offlineNames, listed, settled) => {
      pace.answered(settled, Date.now());
      appAtomRegistry.set(listedComputersAtom, listed.join());
      appAtomRegistry.set(offlineComputerNamesAtom, offlineNames.join("\n"));
      appAtomRegistry.set(unseenComputersAtom, unseen.join("\n"));
      appAtomRegistry.set(offlineComputersAtom, offline.join());
      appAtomRegistry.set(knownComputerCountAtom, known);
    },
    onCameOnline: () => {
      for (const listener of cameOnlineListeners) listener();
    },
  }),
).pipe(
  Stream.provide(FetchHttpClient.layer),
  Stream.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
);
