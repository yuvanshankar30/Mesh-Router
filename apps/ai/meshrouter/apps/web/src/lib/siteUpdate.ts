// Moves an open page to the version that was deployed after it loaded, and lets the Mac app ask
// whether it may restart. The build writes its id into index.html and into /build-id.json.
import { msg } from "gt-react";

import { saveTimelinePositions } from "../components/chat/timelineScrollAnchoring";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { unguardedFetch } from "../gate/session";
import { GUEST_PAGE_PATH } from "../guestPage";
import type { MessageResolver } from "../i18n/messages";
import { pageBuildId } from "./chunkReloadGuard";
import { canReloadNow, saveBeforeReload, watchInput } from "./reloadSafety";

// A tab that comes back to the front checks at once. One left in front asks seldom, because each
// check counts twice against the gate's free day.
const CHECK_MS = 5 * 60_000;
const RETRY_MS = 5_000;
// Switching windows back and forth is not a reason to ask again.
const FRESH_MS = 60_000;
const RELOADED_FOR_KEY = "meshrouter:reloaded-for-builds";

declare global {
  interface Window {
    /** Called by the Mac app (apps/mac/Sources/WebController.swift). */
    meshrouterMac?: {
      /** Whether a restart now loses nothing. True means the page has saved its work. */
      readonly ready: () => boolean;
      /** Saves for a restart the person asked for. False while an edited file is unsaved. */
      readonly save: () => boolean;
      readonly offerRestart: () => void;
    };
    webkit?: {
      readonly messageHandlers?: {
        readonly meshrouterRestart?: { readonly postMessage: (message: null) => void };
        /** Takes the folder to start in. Answers with the chosen one, or null when cancelled. */
        readonly meshrouterPickFolder?: {
          readonly postMessage: (initialPath: string | null) => Promise<string | null>;
        };
        /** The Dock badge: how many chats need the person. */
        readonly meshrouterBadge?: { readonly postMessage: (count: number) => void };
      };
    };
  }
}

/** The id of the site's build, or null for any other answer: offline, signed out or no such file. */
export async function fetchSiteBuildId(
  request: typeof fetch = unguardedFetch,
): Promise<string | null> {
  try {
    const response = await request("/build-id.json", {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const id = typeof body === "object" && body !== null && "id" in body ? body.id : null;
    return typeof id === "string" && /^[0-9a-f]{16}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Whether the page a reload would get is this build. A site can answer for one and not the other. */
async function servesPageOf(id: string, request: typeof fetch): Promise<boolean> {
  try {
    const response = await request("/", {
      cache: "no-store",
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(15_000),
    });
    return response.ok && (await response.text()).includes(`<meta name="build-id" content="${id}"`);
  } catch {
    return false;
  }
}

const reloadedFor = (storage: Storage) =>
  (storage.getItem(RELOADED_FOR_KEY) ?? "").split(" ").filter(Boolean);

/** True once per build and tab, so a site that keeps serving the old page cannot cause a loop. */
export function claimReload(id: string, getStorage = () => window.sessionStorage): boolean {
  try {
    const storage = getStorage();
    const claimed = reloadedFor(storage);
    if (claimed.includes(id)) return false;
    storage.setItem(RELOADED_FOR_KEY, [...claimed, id].slice(-50).join(" "));
    return storage.getItem(RELOADED_FOR_KEY)?.endsWith(id) === true;
  } catch {
    return false;
  }
}

/** Whether to ask the site for the page of this build: a reload is safe now and not yet used up. */
function mayReloadFor(id: string): boolean {
  try {
    return !reloadedFor(window.sessionStorage).includes(id) && canReloadNow();
  } catch {
    return false;
  }
}

export function startSiteUpdates(
  m: MessageResolver,
  request: typeof fetch = unguardedFetch,
  reloadPage: () => void = () => window.location.reload(),
): () => void {
  const stopWatchingInput = watchInput();
  const pageId = pageBuildId();
  let checking = false;
  let leaving = false;
  let answeredAt = Number.NEGATIVE_INFINITY;
  let retry: number | undefined;
  let notice: { readonly about: string; readonly toast: string } | null = null;

  const closeNotice = () => {
    if (notice) toastManager.close(notice.toast);
    notice = null;
  };
  // Once closed by hand, a notice does not come back for the same version.
  const showNotice = (about: string, action: string, onClick: () => void) => {
    if (notice?.about === about) return;
    closeNotice();
    const toast = toastManager.add({
      type: "info",
      title: m(msg("A new version is ready")),
      timeout: 0,
      data: { hideCopyButton: true },
      actionProps: { children: action, onClick },
    });
    notice = { about, toast };
  };

  const reload = () => {
    leaving = true;
    saveTimelinePositions(window.sessionStorage);
    reloadPage();
  };

  const check = async () => {
    if (checking || leaving || document.visibilityState !== "visible" || !navigator.onLine) return;
    checking = true;
    const id = await fetchSiteBuildId(request);
    const isNew = id !== null && id !== pageId;
    // Leaving for a page that does not come would end on an error page, which never checks again.
    const failed = id === null || (isNew && mayReloadFor(id) && !(await servesPageOf(id, request)));
    checking = false;
    // A site that fails is asked again by the next ordinary check, not every few seconds.
    window.clearInterval(retry);
    if (failed || stopped || leaving) return;
    answeredAt = Date.now();
    if (!isNew) {
      if (notice?.about !== "app") closeNotice();
      return;
    }
    // The person may have started something while the site answered.
    if (canReloadNow() && claimReload(id)) return reload();
    // The Mac app's restart brings the new page too.
    if (notice?.about !== "app") showNotice(id, m(msg("Reload")), reload);
    // Only a fresh answer may reload, so a safe moment asks again.
    retry = window.setInterval(() => {
      if (mayReloadFor(id)) void check();
    }, RETRY_MS);
  };

  let stopped = false;
  const stop = [stopWatchingInput, closeNotice, () => window.clearInterval(retry)];
  // Desktop updates itself, and a guest reads somebody else's server.
  if (pageId !== null && !isElectron && window.location.pathname !== GUEST_PAGE_PATH) {
    const onEvent = () => void check();
    const onReturn = () => {
      if (Date.now() - answeredAt >= FRESH_MS) void check();
    };
    const timer = window.setInterval(onEvent, CHECK_MS);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onEvent);
    stop.push(() => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onEvent);
    });
  }

  const macApp = window.webkit?.messageHandlers?.meshrouterRestart;
  if (macApp) {
    // A restart empties sessionStorage. The Mac app has one window, so localStorage is this page's.
    const keepPlace = () => {
      saveTimelinePositions(window.localStorage);
      return true;
    };
    window.meshrouterMac = {
      ready: () => canReloadNow() && keepPlace(),
      save: () => saveBeforeReload() && keepPlace(),
      offerRestart: () =>
        showNotice("app", m(msg("Restart now")), () => {
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WebKit's own handler, not a window
          macApp.postMessage(null);
        }),
    };
    stop.push(() => delete window.meshrouterMac);
  }

  return () => {
    stopped = true;
    for (const dispose of stop) dispose();
  };
}
