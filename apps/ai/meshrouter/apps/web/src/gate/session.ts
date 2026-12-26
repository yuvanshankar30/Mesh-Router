// The page's side of the gate sign-in. The session is an HttpOnly cookie the page never reads.
import { wipeBrowserData, within } from "./wipe";

const RELOADED_AT_KEY = "meshrouter:signed-out-reload";
const RELOAD_GUARD_MS = 30_000;
const CHANNEL = "meshrouter:session-end";
// Which sign-in the stored data belongs to. Cleared with the rest.
const SESSION_KEY = "meshrouter:gate-session";
// Together with the wipe's own limit, a sign-out reloads within about three seconds.
const REQUEST_TIMEOUT_MS = 1_500;
const FIREBASE_TIMEOUT_MS = 300;
// Well inside the gate's 8 idle hours.
const ACTIVE_REPORT_MS = 5 * 60_000;

const socketCloseListeners = new Set<() => void>();

export function onSocketClosed(listener: () => void): () => void {
  socketCloseListeners.add(listener);
  return () => void socketCloseListeners.delete(listener);
}

// Set while this page is ending the session, so only one path clears and reloads.
let ending = false;
// One object to send and listen: a channel does not hear its own messages.
let channel: BroadcastChannel | undefined;

/** Other tabs hold the same threads in memory and would save them again. */
function listenForSessionEnd(): void {
  if (typeof BroadcastChannel === "undefined" || channel) return;
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener("message", () => {
    if (ending) return;
    ending = true;
    void wipeBrowserData({ keepSignIn: true }).then(() => window.location.reload());
  });
}

function tellOtherTabs(): void {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is scoped to the origin
  channel?.postMessage(null);
}

/**
 * Clears this browser and reloads so the gate serves its sign-in page, at most once per guard
 * window. Unsent drafts and unsynced changes are lost with the rest.
 */
export async function reloadSignedOut(): Promise<void> {
  if (ending) return;
  try {
    const now = Date.now();
    const reloadedAt = Number(window.sessionStorage.getItem(RELOADED_AT_KEY) ?? 0);
    if (now - reloadedAt < RELOAD_GUARD_MS) return;
    window.sessionStorage.setItem(RELOADED_AT_KEY, String(now));
  } catch {
    // Without storage the guard cannot hold, and a reload loop is worse than a stale page.
    return;
  }
  ending = true;
  tellOtherTabs();
  await wipeBrowserData({ keepSignIn: true });
  window.location.reload();
}

/**
 * A session can end with no tab open, and then nothing above runs. The next load sees that the
 * data belongs to an earlier sign-in and clears it. A refused request takes the guard's path.
 */
export async function clearEarlierSession(): Promise<void> {
  try {
    const response = await globalThis.fetch("/gate/session");
    if (!response.ok) return;
    // Fixed at sign-in, so it differs for every session and names no one.
    const { expiresAt } = (await response.json()) as { expiresAt?: unknown };
    if (typeof expiresAt !== "string" || ending) return;
    const previous = window.localStorage.getItem(SESSION_KEY);
    if (previous === expiresAt) return;
    if (previous === null) {
      window.localStorage.setItem(SESSION_KEY, expiresAt);
      return;
    }
    ending = true;
    tellOtherTabs();
    // The Firebase user is the one who just signed in.
    await wipeBrowserData({ keepSignIn: true });
    window.location.reload();
  } catch {
    // Offline or blocked storage: the next load asks again.
  }
}

export async function isSignedOutResponse(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  if (response.url && new URL(response.url).origin !== window.location.origin) return false;
  try {
    const body: unknown = await response.clone().json();
    return (
      typeof body === "object" && body !== null && "error" in body && body.error === "signed_out"
    );
  } catch {
    return false;
  }
}

/** Tells the gate a person is here. Nothing else renews the session's idle time. */
export function reportActivity(): void {
  let reportedAt = Number.NEGATIVE_INFINITY;
  const report = (event: Event) => {
    const now = Date.now();
    if (!event.isTrusted || now - reportedAt < ACTIVE_REPORT_MS) return;
    reportedAt = now;
    globalThis.fetch("/gate/active", { method: "POST" }).catch(() => {
      reportedAt = Number.NEGATIVE_INFINITY;
    });
  };
  for (const name of ["pointerdown", "keydown", "wheel", "touchstart"]) {
    window.addEventListener(name, report, { capture: true, passive: true });
  }
}

/**
 * A request the gate refuses reloads the page. A socket cannot say why it closed, so each close
 * asks the computer list, whose refusal does the same.
 */
export function installGateGuards(): void {
  listenForSessionEnd();
  const fetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (await isSignedOutResponse(response)) void reloadSignedOut();
    return response;
  };

  globalThis.WebSocket = class extends globalThis.WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      this.addEventListener("close", () => {
        for (const listener of socketCloseListeners) listener();
      });
    }
  };
  reportActivity();
  void clearEarlierSession();
}

async function signOutFirebase(): Promise<void> {
  const [{ getApps }, { getAuth, signOut }] = await Promise.all([
    import("firebase/app"),
    import("firebase/auth"),
  ]);
  const app = getApps()[0];
  if (app) await signOut(getAuth(app));
}

async function endSession(path: "/gate/signout" | "/gate/signout-all"): Promise<void> {
  if (ending) return;
  ending = true;
  const request = globalThis.fetch(path, { method: "POST", keepalive: true }).then((response) => {
    // 401: the session already ended, so only this browser's data is left to clear.
    if (!response.ok && response.status !== 401) {
      throw new Error(`Sign out failed with status ${response.status}.`);
    }
  });
  try {
    // A request with no answer in time stays in flight, and the page is cleared anyway.
    await Promise.race([request, within(new Promise(() => {}), REQUEST_TIMEOUT_MS)]);
  } catch (error) {
    ending = false;
    throw error;
  }
  tellOtherTabs();
  await within(signOutFirebase(), FIREBASE_TIMEOUT_MS);
  await wipeBrowserData({ keepSignIn: false });
  window.location.reload();
}

export const signOut = () => endSession("/gate/signout");

/** Ends every session on every device, for both allowed accounts. */
export const signOutEverywhere = () => endSession("/gate/signout-all");
