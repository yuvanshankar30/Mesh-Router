import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";

import { offlineComputerNamesAtom } from "../computers";
import { useOfflineRows } from "./store";

/** Says why the chats of a computer that is off are missing where they cannot be read. */
export function SavedChatsNote() {
  const gt = useGT();
  const unreadable = useOfflineRows((state) => state.unreadable);
  const computers = useAtomValue(offlineComputerNamesAtom).split("\n").filter(Boolean).join(", ");
  if (!unreadable || computers === "") return null;
  return (
    <p className="px-2 py-1 text-sm text-muted-foreground">
      {gt`Saved chats from ${{ computers }} don't show here. To see them, sign in to MeshRouter in a browser.`}
    </p>
  );
}
