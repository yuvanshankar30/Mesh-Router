// Removes thread content and computer data from this browser when the gate session ends.
// Anything not listed here as a view preference goes, so a new store is cleared by default.

import { OLD_KEY } from "../../../../packages/contracts/src/legacyNames.ts";

const KEPT_LOCAL_KEYS = new Set([
  `${OLD_KEY}:theme`,
  `${OLD_KEY}:theme-appearance-mode`,
  `${OLD_KEY}:theme-follow-system`,
  `${OLD_KEY}:theme-halves:v1`,
  `${OLD_KEY}:themes:v1`,
  `${OLD_KEY}:typography-advanced`,
  "chat_thread_sidebar_open",
  "chat_thread_sidebar_width",
  `${OLD_KEY}:preview-panel-width`,
  `${OLD_KEY}:pull-request-panel-width`,
  `${OLD_KEY}:issue-panel-width`,
  `${OLD_KEY}:diff-file-tree-width`,
  `${OLD_KEY}.diffFileTreeOpen`,
  `${OLD_KEY}.pullRequestFileTreeOpen`,
  `${OLD_KEY}.fileExplorerOpen`,
  `${OLD_KEY}.renderMarkdown`,
  `${OLD_KEY}.renderMarkdownInDialog`,
  `${OLD_KEY}.renderMermaid`,
  `${OLD_KEY}.renderTable`,
  `${OLD_KEY}.renderBrowserFile`,
  `${OLD_KEY}.diffHideTestFiles`,
  `${OLD_KEY}.resizeImageAttachments`,
  `${OLD_KEY}:sidebar:settled-expanded`,
  `${OLD_KEY}:sidebar:snoozed-expanded`,
  `${OLD_KEY}:sidebar:working-expanded`,
  // A count of saved-list writes, no content.
  "meshrouter.savedSessions.writes",
]);

// Client settings share one blob with per-project and custom-text entries, so only these survive.
const CLIENT_SETTINGS_KEY = `${OLD_KEY}:client-settings:v1` as const;
const KEPT_SETTINGS = [
  "appearanceContrast",
  "chatWidth",
  "diffColorScheme",
  "diffLayout",
  "fontFamilyCode",
  "fontFamilyComposer",
  "fontFamilySans",
  "fontFamilyTerminal",
  "fontSizeCode",
  "fontSizeInterface",
  "fontSizePrompt",
  "fontSizeTerminal",
  "fontSmoothing",
  "glassOpacity",
  "inAppNotificationsEnabled",
  "language",
  "notificationMode",
  "notificationsOnlyWhenNeeded",
  "onboardingCompletedAt",
  "panelAnimationDurationMs",
  "sendShortcut",
  "telemetryTier",
  "telemetryTierUpdatedAt",
  "timestampFormat",
  "wordWrap",
];

export const SESSION_ENDED_KEY = "meshrouter:signed-out-reload";
const KEPT_SESSION_KEYS = new Set([SESSION_ENDED_KEY]);
const SESSION_ENDED_NOTICE_MS = 60_000;

/** Whether this tab was just sent to the sign-in page because its session ended by itself. */
export function sessionJustEnded(): boolean {
  try {
    const endedAt = Number(window.sessionStorage.getItem(SESSION_ENDED_KEY) ?? 0);
    return Date.now() - endedAt < SESSION_ENDED_NOTICE_MS;
  } catch {
    return false;
  }
}
const FIREBASE_AUTH_DATABASE = "firebaseLocalStorageDb";
// Only for browsers that cannot list their databases.
const KNOWN_DATABASES = [
  `${OLD_KEY}:connection-runtime`,
  `${OLD_KEY}:browser-history:v1`,
  `${OLD_KEY}:project-favicons`,
  `${OLD_KEY}:voice-recordings`,
  `${OLD_KEY}:thread-triage-outbox`,
  `${OLD_KEY}:cloud-auth`,
  FIREBASE_AUTH_DATABASE,
];
const DATABASE_TIMEOUT_MS = 600;
const WIPE_TIMEOUT_MS = 1_200;

export function within(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    work.then(done, done);
  });
}

function settingsToKeep(raw: string): string | null {
  try {
    const settings = JSON.parse(raw) as Record<string, unknown>;
    return JSON.stringify(
      Object.fromEntries(
        KEPT_SETTINGS.flatMap((key) => (key in settings ? [[key, settings[key]]] : [])),
      ),
    );
  } catch {
    return null;
  }
}

/**
 * Stops the app from writing back what is about to be removed: pending debounced saves, open
 * database connections and the flush-on-unload handlers. Only a reload undoes this.
 */
function stopWrites() {
  const prototype = globalThis.Storage?.prototype;
  const storage = prototype && { set: prototype.setItem, remove: prototype.removeItem };
  if (prototype) prototype.setItem = prototype.removeItem = prototype.clear = () => {};

  const factory = window.indexedDB;
  const open = factory?.open.bind(factory);
  const transaction = globalThis.IDBDatabase?.prototype.transaction;
  const refuse = () => {
    throw new Error("Signed out.");
  };
  if (factory) factory.open = refuse;
  if (globalThis.IDBDatabase) globalThis.IDBDatabase.prototype.transaction = refuse;
  if (globalThis.CacheStorage) {
    globalThis.CacheStorage.prototype.open = () => Promise.reject(new Error("Signed out."));
  }
  // Capture runs first at the target, so no flush or "unsaved changes" prompt runs.
  window.addEventListener?.("beforeunload", (event) => event.stopImmediatePropagation(), true);
  return { storage, open, transaction };
}

type Originals = ReturnType<typeof stopWrites>;

function clearStorage(
  name: "localStorage" | "sessionStorage",
  keep: { has(key: string): boolean },
  originals: Originals,
): void {
  try {
    const storage = window[name];
    const set = originals.storage?.set ?? storage.setItem;
    const remove = originals.storage?.remove ?? storage.removeItem;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (key === null || keep.has(key)) continue;
      const kept = key === CLIENT_SETTINGS_KEY ? settingsToKeep(storage.getItem(key) ?? "") : null;
      if (kept === null) remove.call(storage, key);
      else set.call(storage, key, kept);
    }
  } catch {
    // Storage can be blocked, and then holds nothing.
  }
}

/** Empties every store first: a delete stays blocked while another tab holds the database. */
async function removeDatabase(name: string, originals: Originals): Promise<void> {
  let cleared = false;
  const remove = () =>
    new Promise<void>((resolve) => {
      const request = window.indexedDB.deleteDatabase(name);
      request.onerror = request.onblocked = () => resolve();
      request.onsuccess = () => {
        cleared = true;
        resolve();
      };
    });
  const empty = new Promise<void>((resolve) => {
    const request = originals.open!(name);
    request.onerror = request.onblocked = () => resolve();
    request.onsuccess = () => {
      const database = request.result;
      const stores = Array.from(database.objectStoreNames);
      const close = (success = false) => {
        if (success) cleared = true;
        database.close();
        resolve();
      };
      if (stores.length === 0) return close(true);
      try {
        const write = originals.transaction!.call(database, stores, "readwrite");
        for (const store of stores) write.objectStore(store).clear();
        write.oncomplete = () => close(true);
        write.onerror = write.onabort = () => close();
      } catch {
        close();
      }
    };
  });
  await within(empty, DATABASE_TIMEOUT_MS);
  await within(remove(), DATABASE_TIMEOUT_MS);
  if (!cleared) throw new Error("Could not clear a previous session.");
}

async function removeDatabases(keepSignIn: boolean, originals: Originals): Promise<void> {
  if (!window.indexedDB) return;
  const names = window.indexedDB.databases
    ? (await window.indexedDB.databases()).flatMap(({ name }) => (name ? [name] : []))
    : KNOWN_DATABASES;
  await Promise.all(
    names
      .filter((name) => !(keepSignIn && name === FIREBASE_AUTH_DATABASE))
      .map((name) => removeDatabase(name, originals)),
  );
}

async function removeCaches(): Promise<void> {
  if (!window.caches) return;
  await Promise.all((await window.caches.keys()).map((name) => window.caches.delete(name)));
}

/**
 * Clears this browser's copy of threads and computers, within a time limit. The caller must
 * reload afterwards. `keepSignIn` leaves the Firebase user, for a session that only expired.
 */
export function wipeBrowserData({ keepSignIn }: { keepSignIn: boolean }): Promise<void> {
  const originals = stopWrites();
  clearStorage("localStorage", KEPT_LOCAL_KEYS, originals);
  clearStorage("sessionStorage", KEPT_SESSION_KEYS, originals);
  return within(
    Promise.allSettled([removeDatabases(keepSignIn, originals), removeCaches()]),
    WIPE_TIMEOUT_MS,
  );
}

/**
 * For the sign-in page, which the gate serves only without a session: clears what a session that
 * ended with no tab open left behind. Firebase's own keys stay, a sign-in may be under way.
 */
export async function wipeLeftovers(verify = false): Promise<void> {
  const factory = window.indexedDB;
  const { setItem: set, removeItem: remove } = globalThis.Storage.prototype;
  const originals: Originals = {
    storage: { set, remove },
    open: factory?.open.bind(factory),
    transaction: globalThis.IDBDatabase?.prototype.transaction,
  };
  const keeping = (keys: ReadonlySet<string>) => ({
    has: (key: string) => keys.has(key) || key.startsWith("firebase:"),
  });
  clearStorage("localStorage", keeping(KEPT_LOCAL_KEYS), originals);
  clearStorage("sessionStorage", keeping(KEPT_SESSION_KEYS), originals);
  const work = Promise.all([removeDatabases(true, originals), removeCaches()]);
  // The sign-in page can continue after a timeout. The app must verify every store
  // was cleared before it records the next owner and starts reading cached data.
  if (verify) await work;
  else await within(work, WIPE_TIMEOUT_MS);
}
