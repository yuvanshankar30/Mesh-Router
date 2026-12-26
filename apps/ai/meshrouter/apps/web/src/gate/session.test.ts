import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const reload = vi.fn();
const deleted: string[] = [];
let session: typeof import("./session");

class FakeStorage {
  readonly items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

let local: FakeStorage;
let tab: FakeStorage;

/** Every request succeeds, or with `blocked` never answers. */
function fakeIndexedDb(blocked: boolean) {
  const request = (result?: unknown) => {
    const pending: { result?: unknown; onsuccess?: () => void } = { result };
    if (!blocked) queueMicrotask(() => pending.onsuccess?.());
    return pending;
  };
  return {
    databases: async () => [
      { name: "t3code:connection-runtime" },
      { name: "firebaseLocalStorageDb" },
    ],
    open: () => request({ objectStoreNames: [], close: () => {} }),
    deleteDatabase: (name: string) => {
      deleted.push(name);
      return request();
    },
  };
}

function stubBrowser(blocked = false) {
  local = new FakeStorage();
  tab = new FakeStorage();
  vi.stubGlobal("Storage", FakeStorage);
  vi.stubGlobal("window", {
    location: { origin: "https://ai.example.com", reload },
    localStorage: local,
    sessionStorage: tab,
    indexedDB: fakeIndexedDb(blocked),
  });
}

// The wipe patches Storage and remembers it ran, so each test starts from a fresh copy.
const originalMethods = { ...Object.getOwnPropertyDescriptors(FakeStorage.prototype) };

beforeEach(async () => {
  stubBrowser();
  vi.resetModules();
  session = await import("./session");
});

afterEach(() => {
  Object.defineProperties(FakeStorage.prototype, originalMethods);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reload.mockReset();
  deleted.length = 0;
});

describe("gate session", () => {
  it("recognizes only the gate's signed-out answer", async () => {
    const answer = (status: number, body: unknown) =>
      session.isSignedOutResponse(Response.json(body, { status }));
    await expect(answer(401, { error: "signed_out" })).resolves.toBe(true);
    await expect(answer(401, { error: "invalid_token" })).resolves.toBe(false);
    await expect(answer(503, { error: "computer_offline" })).resolves.toBe(false);
  });

  it("reloads once, not in a loop", async () => {
    await Promise.all([session.reloadSignedOut(), session.reloadSignedOut()]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("clears content, keeps view preferences and the sign-in, and blocks late saves", async () => {
    local.setItem("t3code:composer-drafts:v1", "secret");
    local.setItem("meshrouter:computers", "[]");
    local.setItem("t3code:theme", "dark");
    local.setItem(
      "t3code:client-settings:v1",
      JSON.stringify({ timestampFormat: "24-hour", speechCustomWords: ["secret"] }),
    );
    tab.setItem("t3code:sidebar-project-scope:v1", "secret");

    await session.reloadSignedOut();
    local.setItem("t3code:composer-drafts:v1", "written back");

    expect(Object.fromEntries(local.items)).toEqual({
      "t3code:theme": "dark",
      "t3code:client-settings:v1": JSON.stringify({ timestampFormat: "24-hour" }),
    });
    expect([...tab.items.keys()]).toEqual(["meshrouter:signed-out-reload"]);
    expect(deleted).toEqual(["t3code:connection-runtime"]);
  });

  it("clears data left by an earlier sign-in, once", async () => {
    let expiresAt = "2026-01-01T00:00:00.000Z";
    vi.stubGlobal("fetch", async () => Response.json({ expiresAt }));
    local.setItem("t3code:composer-drafts:v1", "draft");

    // The first sign-in seen only records itself, and a reload of it changes nothing.
    await session.clearEarlierSession();
    await session.clearEarlierSession();
    expect(local.getItem("t3code:composer-drafts:v1")).toBe("draft");
    expect(reload).not.toHaveBeenCalled();

    expiresAt = "2026-01-02T00:00:00.000Z";
    await session.clearEarlierSession();
    expect([...local.items.keys()]).toEqual([]);
    expect(deleted).toEqual(["t3code:connection-runtime"]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("removes the Firebase sign-in on explicit sign-out", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
    await session.signOut();
    expect(deleted).toContain("firebaseLocalStorageDb");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps everything when the gate refuses to sign out", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
    local.setItem("t3code:composer-drafts:v1", "draft");
    await expect(session.signOut()).rejects.toThrow("500");
    expect(local.getItem("t3code:composer-drafts:v1")).toBe("draft");
    expect(reload).not.toHaveBeenCalled();
  });

  it("reports a person's input at most every five minutes, and never a script's", () => {
    vi.useFakeTimers();
    const listeners = new Map<string, (event: unknown) => void>();
    const sent = vi.fn(async (_url: string) => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", sent);
    vi.stubGlobal("window", {
      addEventListener: (name: string, listener: (event: unknown) => void) =>
        listeners.set(name, listener),
    });
    session.reportActivity();
    listeners.get("keydown")!({ isTrusted: false });
    expect(sent).not.toHaveBeenCalled();
    listeners.get("keydown")!({ isTrusted: true });
    listeners.get("pointerdown")!({ isTrusted: true });
    expect(sent.mock.calls.map(([url]) => url)).toEqual(["/gate/active"]);
    vi.advanceTimersByTime(5 * 60_000);
    listeners.get("wheel")!({ isTrusted: true });
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("reloads within three seconds when nothing answers", async () => {
    stubBrowser(true);
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    // Loaded ahead so the timers below are the only thing left to wait for.
    await Promise.all([import("firebase/app"), import("firebase/auth")]);
    vi.useFakeTimers();
    const done = session.signOutEverywhere();
    await vi.advanceTimersByTimeAsync(3_000);
    await done;
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
