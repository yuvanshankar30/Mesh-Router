import { create } from "zustand";

import type { SavedSession } from "./logic";

export interface OfflineRow extends SavedSession {
  /** The computer's environment here, when this browser has connected to it. */
  readonly environmentId: string | null;
}

export const useOfflineRows = create<{
  readonly rows: ReadonlyArray<OfflineRow>;
  /** The page has no Firebase user to read them as. The Mac app never has one. */
  readonly unreadable: boolean;
}>(() => ({ rows: [], unreadable: false }));

let started = false;

/** Loads Firebase and starts saving, once per page. Never breaks the app. */
export function startSavedSessions(): void {
  if (started) return;
  started = true;
  import("./sync")
    .then((sync) => sync.run())
    .catch((error: unknown) => {
      console.warn("Saved sessions are off:", (error as { code?: string })?.code ?? "unavailable");
    });
}
