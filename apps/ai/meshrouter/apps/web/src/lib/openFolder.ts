import { openCommandPalette } from "../commandPaletteBus";
import type { DraftId } from "../composerDraftStore";
import { macFolderPicker } from "./macFolder";

/**
 * Opens a folder as a project: with the Mac's own folder window on this Mac, and with the command
 * palette's folder list for any other computer.
 */
export async function openFolder(draftId?: DraftId | null): Promise<void> {
  let path: string | null = null;
  const pick = macFolderPicker();
  if (pick) {
    try {
      path = await pick();
      if (path === null) return;
    } catch {
      // An app that refuses still leaves the folder list.
    }
  }
  openCommandPalette({ open: "add-project", draftId: draftId ?? null, folder: { path } });
}
