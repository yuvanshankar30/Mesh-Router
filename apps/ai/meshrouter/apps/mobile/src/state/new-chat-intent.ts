export type NewChatIntent = "dictation";

/** Long enough for a project picker in between, short enough that a later new chat stays silent. */
const INTENT_LIFETIME_MS = 60_000;

let pending: { readonly intent: NewChatIntent; readonly setAtMs: number } | null = null;

/** Says what the next new chat's composer should do when it appears. */
export function setNewChatIntent(intent: NewChatIntent): void {
  pending = { intent, setAtMs: Date.now() };
}

/** Reads the intent once: a second call gets null. */
export function takeNewChatIntent(): NewChatIntent | null {
  const taken = pending;
  pending = null;
  return taken && Date.now() - taken.setAtMs < INTENT_LIFETIME_MS ? taken.intent : null;
}
