import { isGateTarget } from "@meshrouter/client-runtime/connection";
import { runAtomCommand } from "@meshrouter/client-runtime/state/runtime";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../state/atom-registry";
import {
  keepOwnComputers,
  setOwnComputersList,
  setOwnerChangedHook,
  signOutOfGate,
} from "./session";

/** The computers the person added themselves, by address: everything the website did not list. */
const directIds = (): ReadonlyArray<EnvironmentId> =>
  [...appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries]
    .filter(([, entry]) => !isGateTarget(entry.target))
    .map(([environmentId]) => environmentId);

export const hasDirectComputerAtom = Atom.make((get) =>
  [...get(environmentCatalog.catalogValueAtom).entries.values()].some(
    (entry) => !isGateTarget(entry.target),
  ),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:has-direct-computer"));

/** Before the saved computers are read, none would be found. */
function catalogReady(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    let stop: (() => void) | undefined;
    stop = appAtomRegistry.subscribe(
      environmentCatalog.catalogValueAtom,
      ({ isReady }) => {
        if (!isReady || done) return;
        done = true;
        stop?.();
        resolve();
      },
      { immediate: true },
    );
    // Ready at once: the callback ran before there was anything to stop.
    if (done) stop();
  });
}

let removing: Promise<unknown> = Promise.resolve();

/**
 * Removes them, or only those in `only`, with their chats and unsent messages. Resolves with how
 * many there were.
 */
export function removeDirectComputers(only?: ReadonlyArray<string>): Promise<number> {
  const next = removing.then(async () => {
    await catalogReady();
    const ids = directIds().filter((id) => only?.includes(id) ?? true);
    for (const environmentId of ids) {
      const result = await runAtomCommand(
        appAtomRegistry,
        environmentCatalog.remove,
        environmentId,
        { reportFailure: false },
      );
      if (result._tag === "Failure") throw new Error("Could not remove a computer.");
    }
    return ids.length;
  });
  removing = next.catch(() => {});
  return next;
}

/**
 * Signs out of the website and removes these too. They go before the app reopens signed out, so it
 * opens on Welcome. Failing to remove one does not undo the sign-out.
 */
export const signOutRemovingDirect = (
  everywhere: boolean,
  onRemoveFailed: (error: unknown) => void,
): Promise<void> => signOutOfGate(everywhere, () => removeDirectComputers().catch(onRemoveFailed));

/** Called before the app first asks who is signed in. */
export function installDirectComputerHooks(): void {
  setOwnComputersList(async () => {
    await catalogReady();
    return directIds();
  });

  appAtomRegistry.subscribe(
    environmentCatalog.catalogValueAtom,
    ({ isReady }) => {
      if (isReady) keepOwnComputers(directIds());
    },
    { immediate: true },
  );

  // One person's chats never show for the next one.
  setOwnerChangedHook(async (only) => {
    if ((await removeDirectComputers(only)) === 0) return;
    const m = await getMessages();
    Dialog.alert(m(msg("Computers added by the last account were removed from this iPhone.")));
  });
}
