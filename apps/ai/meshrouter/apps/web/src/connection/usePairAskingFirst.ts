import {
  type ConnectionOnboarding,
  ConnectionTransientError,
  type ListedComputerError,
  pairAskingFirst,
} from "@meshrouter/client-runtime/connection";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";

import { requestConfirmDialog } from "../confirmDialog";
import { useAtomCommand } from "../state/use-atom-command";
import { connectPairing } from "./onboarding";

const isTransientError = Schema.is(ConnectionTransientError);

/**
 * Whether nothing usable answered at the address. The error then names the address and the technical
 * cause, which belong in the browser's log and not on the page.
 */
export function noComputerAnswered(error: unknown): boolean {
  if (!isTransientError(error) || error.failureCause !== undefined) return false;
  const { reason } = error;
  return reason === "network" || reason === "timeout" || reason === "remote-unavailable";
}

/**
 * Pairs with an address the person gave, asking before it takes over a computer the website lists.
 * Null when they say no.
 */
export function usePairAskingFirst(options: Parameters<typeof useAtomCommand>[1]) {
  const gt = useGT();
  const m = useMessages();
  const connect = useAtomCommand(connectPairing, options);
  const ask = async (error: ListedComputerError) =>
    // The question on its own line becomes the window's title.
    (await requestConfirmDialog(error.i18nMessage.map((sentence) => m(sentence)).join("\n"), {
      confirmLabel: gt`Connect directly`,
    })) === true;
  return (input: ConnectionOnboarding.PairingConnectionInput) =>
    pairAskingFirst(
      (replaceListed) => connect(replaceListed === undefined ? input : { ...input, replaceListed }),
      ask,
    );
}
