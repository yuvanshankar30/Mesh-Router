// The page's side of the gate sign-in. The session is an HttpOnly cookie the page never reads.
import { SESSION_ENDED_KEY, wipeBrowserData, wipeLeftovers, within } from "./wipe";

const RELOAD_GUARD_MS = 30_000;
const CHANNEL = "meshrouter:session-end";
// Which sign-in the stored data belongs to, by its start time. Cleared with the rest.
const SESSION_KEY = "meshrouter:gate-session:v2";
const OWNER_KEY = "meshrouter:gate-owner";
// Held a time limit, so an old value cannot be compared with a start time.
const LEGACY_SESSION_KEY = "meshrouter:gate-session";
// Together with the wipe's own limit, a sign-out reloads within about three seconds.
const REQUEST_TIMEOUT_MS = 1_500;
const FIREBASE_TIMEOUT_MS = 300;
const ASK_TIMEOUT_MS = 10_000;
const ASK_AGAIN_AFTER_MS = [500, 2_000];
// Well inside the gate's 8 idle hours.
const ACTIVE_REPORT_MS = 5 * 60_000;
const WARN_BEFORE_MS = 10 * 60_000;
const WARN_CHECK_MS = 30_000;

/** For a request whose refusal must not end the session here. Taken before the guard wraps it. */
export const unguardedFetch: typeof fetch = globalThis.fetch.bind(globalThis);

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
    try {
      window.sessionStorage.setItem(SESSION_ENDED_KEY, String(Date.now()));
    } catch {
      // Without storage the sign-in page only leaves out why it is there.
    }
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
    const reloadedAt = Number(window.sessionStorage.getItem(SESSION_ENDED_KEY) ?? 0);
    if (now - reloadedAt < RELOAD_GUARD_MS) return;
    window.sessionStorage.setItem(SESSION_ENDED_KEY, String(now));
  } catch {
    // Without storage the guard cannot hold, and a reload loop is worse than a stale page.
    return;
  }
  ending = true;
  tellOtherTabs();
  await wipeBrowserData({ keepSignIn: true });
  window.location.reload();
}

/** Asks a few times. Without an answer nothing stored here may show: it can be someone else's. */
async function askSession(): Promise<Response> {
  for (let tries = 0; ; tries++) {
    try {
      const response = await globalThis.fetch("/gate/session", {
        cache: "no-store",
        signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
      });
      if (response.status < 500) return response;
      throw new Error(`The gate answered ${response.status}.`);
    } catch (cause) {
      const wait = ASK_AGAIN_AFTER_MS[tries];
      if (wait === undefined) {
        // The start screen knows it by this name.
        throw Object.assign(new Error("The gate did not answer.", { cause }), {
          name: "GateUnreachable",
        });
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

let checked: { readonly email: string; readonly endsAt: string | null } | null = null;

/** What the check at startup read about the session, so that the page need not ask it again. */
export const checkedSession = () => checked;

export function forgetCheckedSession(): void {
  checked = null;
}

const sessionEnd = (answer: { readonly endsAt?: unknown; readonly expiresAt?: unknown }) => {
  const end = answer.endsAt ?? answer.expiresAt;
  return typeof end === "string" ? end : null;
};

/**
 * A session can end with no tab open, and then nothing above runs. The next load sees that the
 * data belongs to an earlier sign-in and clears it. A refused request takes the guard's path.
 */
export async function clearEarlierSession(): Promise<boolean> {
  if (ending) return false;
  const response = await askSession();
  if (response.status === 401) {
    await reloadSignedOut();
    return false;
  }
  if (!response.ok) throw new Error("Could not verify the gate session.");
  const answer = (await response.json()) as {
    email?: unknown;
    createdAt?: unknown;
    endsAt?: unknown;
    expiresAt?: unknown;
  };
  const { email, createdAt, expiresAt } = answer;
  if (ending) return false;
  const start = typeof createdAt === "string" ? createdAt : null;
  const end = typeof expiresAt === "string" ? expiresAt : null;
  const session = start ?? end;
  if (!session || typeof email !== "string" || !email) throw new Error("Invalid gate session.");

  const local = window.localStorage;
  const tab = window.sessionStorage;
  const previous = local.getItem(SESSION_KEY);
  const legacy = local.getItem(LEGACY_SESSION_KEY);
  const owner = local.getItem(OWNER_KEY);
  const visit = JSON.stringify([email, session]);
  const tabVisit = tab.getItem(OWNER_KEY);
  if (
    (owner !== null && owner !== email) ||
    (previous !== null ? previous !== start : legacy !== null && legacy !== end)
  ) {
    ending = true;
    tellOtherTabs();
    await wipeBrowserData({ keepSignIn: true });
    window.location.reload();
    return false;
  }
  // A tab the browser put to sleep or reopened keeps its own storage from an earlier sign-in. The
  // rest is this sign-in's, with drafts other tabs are writing.
  if (tabVisit !== null && tabVisit !== visit) tab.clear();
  // A missing marker is not proof that this browser has no cached data.
  if (previous === null && legacy === null) await wipeLeftovers(true);
  if (ending) return false;
  local.setItem(OWNER_KEY, email);
  tab.setItem(OWNER_KEY, visit);
  local.setItem(start ? SESSION_KEY : LEGACY_SESSION_KEY, session);
  if (start) local.removeItem(LEGACY_SESSION_KEY);
  checked = { email, endsAt: sessionEnd(answer) };
  return true;
}

/**
 * When the gate would end the session if nothing more is done, by either limit. Asking is not use.
 * Null when the gate gives no answer.
 */
export async function readSessionEnd(): Promise<string | null> {
  try {
    const response = await globalThis.fetch("/gate/session");
    if (!response.ok) return null;
    return sessionEnd((await response.json()) as { endsAt?: unknown; expiresAt?: unknown });
  } catch {
    return null;
  }
}

/**
 * Calls `warn` ten minutes ahead of the session's end. Input here or elsewhere moves an idle end
 * later, so it is asked again before warning, and a warning that no longer holds is withdrawn.
 * Reads the clock at intervals, because one timer that long stops while the computer sleeps.
 */
export function warnBeforeSessionEnd(
  endsAt: string,
  readEnd: () => Promise<string | null>,
  warn: (endsAt: string) => () => void,
): void {
  let end = endsAt;
  let warned: { end: string; withdraw: () => void } | undefined;
  let asking = false;
  const check = async () => {
    if (asking || Date.now() < Date.parse(end) - WARN_BEFORE_MS) return;
    asking = true;
    end = (await readEnd()) ?? end;
    asking = false;
    if (warned && warned.end !== end) {
      warned.withdraw();
      warned = undefined;
    }
    if (!warned && Date.now() >= Date.parse(end) - WARN_BEFORE_MS) {
      warned = { end, withdraw: warn(end) };
    }
  };
  setInterval(() => void check(), WARN_CHECK_MS);
  void check();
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

let asking = false;

/**
 * Ends the session here if the gate says so. The gate passes a computer's answers on unchanged, so
 * a computer could fake one: only an answer from the gate's own address counts, and any other just
 * makes the page ask there. One question at a time, unguarded, so it never leads to another.
 */
async function endIfSignedOut(response: Response, ask: typeof fetch): Promise<void> {
  if (!(await isSignedOutResponse(response))) return;
  if (response.url && new URL(response.url).pathname.startsWith("/gate/")) return reloadSignedOut();
  if (asking || ending) return;
  asking = true;
  try {
    const answer = await ask("/gate/session", {
      cache: "no-store",
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    if (await isSignedOutResponse(answer)) await reloadSignedOut();
  } catch {
    // No answer is not a no. The next refusal asks again.
  } finally {
    asking = false;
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
 * A request the gate itself refuses reloads the page. A socket cannot say why it closed, so each close
 * asks the computer list, whose refusal does the same.
 */
export function installGateGuards(): void {
  listenForSessionEnd();
  const fetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const response = await fetch(input, init);
    void endIfSignedOut(response, fetch);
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
  // A sign-in page can clear local storage while an older tab is still open.
  window.addEventListener("storage", (event) => {
    if (event.key === OWNER_KEY && event.oldValue !== null && event.newValue !== event.oldValue) {
      void reloadSignedOut();
    }
  });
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

/** Ends this person's sessions on all devices. */
export const signOutEverywhere = () => endSession("/gate/signout-all");
