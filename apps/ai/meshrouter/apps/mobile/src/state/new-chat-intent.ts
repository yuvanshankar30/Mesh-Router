export type NewChatIntent = "dictation";

/** Long enough for a project picker in between, short enough that a late choice stays silent. */
const INTENT_LIFETIME_MS = 60_000;

let pending: {
  readonly intent: NewChatIntent;
  readonly setAtMs: number;
  /** The one new chat this is for; null between the tap and the opening it causes. */
  readonly requestId: string | null;
} | null = null;

/** Says what the new chat opened next should do. Call it right before opening that chat. */
export function setNewChatIntent(intent: NewChatIntent): void {
  pending = { intent, setAtMs: Date.now(), requestId: null };
}

/**
 * Ties the intent just set to the new chat being opened, whose id also travels through the project
 * picker. A new chat opened without one drops what an earlier, abandoned one left behind.
 */
export function claimNewChatIntent(requestId: string): void {
  pending = pending?.requestId === null ? { ...pending, requestId } : null;
}

/** Reads the intent of the new chat `requestId` once: a second call, or any other chat, gets null. */
export function takeNewChatIntent(requestId: string): NewChatIntent | null {
  if (pending?.requestId !== requestId) return null;
  const { intent, setAtMs } = pending;
  pending = null;
  return Date.now() - setAtMs < INTENT_LIFETIME_MS ? intent : null;
}
