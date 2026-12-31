import {
  type ConnectionOnboarding,
  type ListedComputerError,
  pairAskingFirst,
} from "@t3tools/client-runtime/connection";
import { useGT, useMessages } from "gt-react";

import { requestConfirmDialog } from "../confirmDialog";
import { useAtomCommand } from "../state/use-atom-command";
import { connectPairing } from "./onboarding";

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
