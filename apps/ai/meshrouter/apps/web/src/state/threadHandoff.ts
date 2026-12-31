import {
  hasLinkedMachine,
  offersLinkedEnvironments,
} from "@meshrouter/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@meshrouter/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { createThreadDialog } from "../components/chat/threadOverlayRetention";
import { connectionAtomRuntime } from "../connection/runtime";
import { isGateApp } from "../env";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { peerLinkEnvironment } from "./peerLinks";
import { environmentPresentations, environmentSummaries } from "./presentation";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

/**
 * Whether `environmentId` offers links and this client may move its threads over one. The gate app
 * cannot make a link, so it also needs one made on the computer itself.
 */
export const canMoveThreadsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      offersLinkedEnvironments(
        get(environmentPresentations.serverConfigsAtom).get(environmentId),
      ) &&
      get(threadHandoffEnvironment.start.permissionAtom(environmentId)) &&
      (!isGateApp() ||
        hasLinkedMachine(get(peerLinkEnvironment.names({ environmentId, input: {} })))),
  ).pipe(Atom.withLabel(`thread-handoff:available:${environmentId}`)),
);

export function readCanMoveThreads(environmentId: EnvironmentId): boolean {
  return appAtomRegistry.get(canMoveThreadsAtom(environmentId));
}

const anyMovableAtom = Atom.make((get) =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).map((id) => get(canMoveThreadsAtom(id))),
).pipe(Atom.withLabel("thread-handoff:available"));

/** Keeps the links loaded: a menu reads them once, when it opens. */
export function startLinkedMachineLookup(): void {
  appAtomRegistry.mount(anyMovableAtom);
}

export const threadHandoffDialog = createThreadDialog("thread-handoff:dialog-thread");
export const openThreadHandoffDialog = threadHandoffDialog.open;

/** Failed moves this client closed, hidden until the environment clears them. */
export const dismissedThreadHandoffsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-handoff:dismissed"),
);
