import { OLD_KEY } from "@meshrouter/contracts/legacyNames";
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
      { name: `${OLD_KEY}:connection-runtime` },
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

  describe("a refused request", () => {
    const signedOutFrom = (path: string) => {
      const response = Response.json({ error: "signed_out", removed: true }, { status: 401 });
      Object.defineProperty(response, "url", { value: `https://ai.example.com${path}` });
      return response;
    };
    /** Installs the guard over a gate that answers `/gate/session` like this. */
    function guard(answer: () => Promise<Response>) {
      const asked = vi.fn(answer);
      vi.stubGlobal("WebSocket", vi.fn());
      vi.stubGlobal("BroadcastChannel", undefined);
      vi.stubGlobal("fetch", async (input: string) =>
        input !== "/gate/session" ? signedOutFrom(input) : asked(),
      );
      Object.assign(window, { addEventListener: vi.fn() });
      session.installGateGuards();
      local.setItem(`${OLD_KEY}:composer-drafts:v1`, "draft");
      return {
        asked,
        request: (path: string) => {
          return fetch(path);
        },
      };
    }
    // oxlint-disable-next-line meshrouter/no-real-time-wait-in-tests -- a zero-delay macrotask boundary: the guard has then had its chance to wipe, which nothing else marks
    const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("wipes nothing when only a computer says signed out", async () => {
      const { asked, request } = guard(async () => Response.json({ createdAt: "now" }));
      await Promise.all([request("/env/pc/a"), request("/env/pc/b"), request("/env/pc/c")]);
      await settled();
      expect(asked).toHaveBeenCalledOnce();
      expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBe("draft");
      expect(reload).not.toHaveBeenCalled();
      // The next refusal is a new question.
      await request("/env/pc/a");
      await settled();
      expect(asked).toHaveBeenCalledTimes(2);
      expect(reload).not.toHaveBeenCalled();
    });

    it("keeps everything when the gate gives no answer", async () => {
      const { request } = guard(() => Promise.reject(new TypeError("offline")));
      await request("/env/pc/a");
      await settled();
      expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBe("draft");
      expect(reload).not.toHaveBeenCalled();
    });

    it("clears and reloads once the gate confirms it", async () => {
      const { asked, request } = guard(async () => signedOutFrom("/gate/session"));
      await request("/env/pc/a");
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
      expect(asked).toHaveBeenCalledOnce();
      expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBeNull();
    });

    it("believes the gate's own answer without asking", async () => {
      const { asked, request } = guard(async () => signedOutFrom("/gate/session"));
      await request("/gate/computers");
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
      expect(asked).not.toHaveBeenCalled();
    });
  });

  it("warns once, ten minutes before the session ends", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    const end = "2026-01-02T00:00:00.000Z";
    const warn = vi.fn(() => () => {});
    session.warnBeforeSessionEnd(end, async () => end, warn);
    await vi.advanceTimersByTimeAsync(23 * 3_600_000 + 49 * 60_000);
    expect(warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(warn).toHaveBeenCalledExactlyOnceWith(end);
  });

  it("follows the idle end the gate reports, and withdraws a warning that input made stale", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    let end = "2026-01-01T08:00:00.000Z";
    const withdraw = vi.fn();
    const warn = vi.fn(() => withdraw);
    const readEnd = vi.fn(async () => end);
    session.warnBeforeSessionEnd(end, readEnd, warn);
    await vi.advanceTimersByTimeAsync(7 * 3_600_000);
    expect(readEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(51 * 60_000);
    expect(warn).toHaveBeenCalledExactlyOnceWith(end);
    end = "2026-01-01T15:51:00.000Z";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(withdraw).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(8 * 3_600_000);
    expect(warn).toHaveBeenLastCalledWith(end);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("lets the sign-in page say a session just ended by itself", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1), toFake: ["Date"] });
    const { sessionJustEnded } = await import("./wipe");
    expect(sessionJustEnded()).toBe(false);
    await session.reloadSignedOut();
    expect(sessionJustEnded()).toBe(true);
    vi.setSystemTime(Date.UTC(2026, 0, 1, 0, 1, 1));
    expect(sessionJustEnded()).toBe(false);
  });

  it("says so in the other tabs as well", async () => {
    let hear: (() => void) | undefined;
    class FakeChannel {
      addEventListener(_type: string, listener: () => void) {
        hear = listener;
      }
    }
    vi.stubGlobal("BroadcastChannel", FakeChannel);
    vi.stubGlobal("WebSocket", vi.fn());
    Object.assign(window, { fetch: vi.fn(), WebSocket, addEventListener: vi.fn() });
    const { sessionJustEnded } = await import("./wipe");
    session.installGateGuards();
    hear!();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(sessionJustEnded()).toBe(true);
  });

  it("keeps notifications on for the next sign-in", async () => {
    const kept = {
      inAppNotificationsEnabled: true,
      notificationMode: "notifications-and-sound",
      notificationsOnlyWhenNeeded: true,
    };
    local.setItem(`${OLD_KEY}:client-settings:v1`, JSON.stringify(kept));
    await session.reloadSignedOut();
    expect(JSON.parse(local.getItem(`${OLD_KEY}:client-settings:v1`)!)).toEqual(kept);
  });

  it("clears content, keeps view preferences and the sign-in, and blocks late saves", async () => {
    local.setItem(`${OLD_KEY}:composer-drafts:v1`, "secret");
    local.setItem("meshrouter:computers", "[]");
    local.setItem(`${OLD_KEY}:theme`, "dark");
    local.setItem(
      `${OLD_KEY}:client-settings:v1`,
      JSON.stringify({ timestampFormat: "24-hour", speechCustomWords: ["secret"] }),
    );
    tab.setItem(`${OLD_KEY}:sidebar-project-scope:v1`, "secret");

    await session.reloadSignedOut();
    local.setItem(`${OLD_KEY}:composer-drafts:v1`, "written back");

    expect(Object.fromEntries(local.items)).toEqual({
      [`${OLD_KEY}:theme` as const]: "dark",
      [`${OLD_KEY}:client-settings:v1` as const]: JSON.stringify({ timestampFormat: "24-hour" }),
    });
    expect([...tab.items.keys()]).toEqual(["meshrouter:signed-out-reload"]);
    expect(deleted).toEqual([`${OLD_KEY}:connection-runtime`]);
  });

  it.each(["email", "expired", "signed out"])(
    "blocks startup with old titles, drafts and computers after a change (%s)",
    async (change) => {
      let info = { email: "a@example.com", createdAt: "first" };
      vi.stubGlobal("fetch", async (url: string) =>
        url === "/gate/session" ? Response.json(info) : new Response(null, { status: 204 }),
      );
      await session.clearEarlierSession();
      const keys = [`${OLD_KEY}:composer-drafts:v1`, "meshrouter:computers", "thread-title"];
      for (const key of keys) local.setItem(key, "old");
      tab.setItem("thread", "old");
      if (change === "signed out") await session.signOut();
      info = {
        email: change === "expired" ? info.email : "b@example.com",
        createdAt: change === "email" ? "first" : "second",
      };
      expect(await session.clearEarlierSession()).toBe(false);
      for (const key of keys) expect(local.getItem(key)).toBeNull();
      expect(tab.getItem("thread")).toBeNull();
      expect(deleted).toContain(`${OLD_KEY}:connection-runtime`);
      expect(reload).toHaveBeenCalledOnce();
    },
  );

  it("clears only itself when a tab from an earlier sign-in is opened again", async () => {
    let info = { email: "a@example.com", createdAt: "first" };
    vi.stubGlobal("fetch", async () => Response.json(info));
    await session.clearEarlierSession();
    const oldTab = tab;
    oldTab.setItem(`${OLD_KEY}:sidebar-project-scope:v1`, "old");

    // Another tab signs in again and gets a draft.
    stubBrowser();
    info = { email: "b@example.com", createdAt: "second" };
    await session.clearEarlierSession();
    local.setItem(`${OLD_KEY}:composer-drafts:v1`, "new draft");
    deleted.length = 0;

    Object.assign(window, { sessionStorage: oldTab });
    expect(await session.clearEarlierSession()).toBe(true);
    expect(oldTab.getItem(`${OLD_KEY}:sidebar-project-scope:v1`)).toBeNull();
    expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBe("new draft");
    expect(deleted).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(["read", "write"])(
    "clears cached chats after a saved list %s gets a 401",
    async (action) => {
      const { readSaved, writeSaved } = await import("./savedSessions/remote");
      local.setItem(`${OLD_KEY}:composer-drafts:v1`, "old draft");
      const refused = async () => Response.json({ error: "signed_out" }, { status: 401 });
      if (action === "read") {
        expect(await readSaved(refused, new Set(["lab"]))).toEqual({ kind: "signed-out" });
      } else {
        expect(await writeSaved(refused, [{ id: "lab_one", session: null }])).toBe("signed-out");
      }
      expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBeNull();
      expect(reload).toHaveBeenCalledOnce();
    },
  );

  it("does not claim old caches when a database cannot be cleared", async () => {
    stubBrowser(true);
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () =>
      Response.json({ email: "b@example.com", createdAt: "second" }),
    );
    const checked = expect(session.clearEarlierSession()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(3_000);
    await checked;
    expect(local.getItem("meshrouter:gate-session:v2")).toBeNull();
  });

  it("does not open cached chats without an answer from the gate", async () => {
    vi.useFakeTimers();
    const ask = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", ask);
    const checked = expect(session.clearEarlierSession()).rejects.toMatchObject({
      name: "GateUnreachable",
    });
    await vi.advanceTimersByTimeAsync(3_000);
    await checked;
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("opens after the gate missed one question", async () => {
    vi.useFakeTimers();
    const ask = vi
      .fn(async () => Response.json({ email: "a@example.com", createdAt: "first" }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", ask);
    const checked = session.clearEarlierSession();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await checked).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("clears data left by an earlier sign-in, once", async () => {
    let info = {
      email: "a@example.com",
      createdAt: "2026-01-01T00:00:00.000Z",
      expiresAt: "2026-01-01T08:00:00.000Z",
    };
    vi.stubGlobal("fetch", async () => Response.json(info));
    local.setItem(`${OLD_KEY}:composer-drafts:v1`, "draft");
    local.setItem("meshrouter:gate-session", "2026-01-01T08:00:00.000Z");

    // The first sign-in seen only records itself, and a reload of it changes nothing.
    await session.clearEarlierSession();
    await session.clearEarlierSession();
    expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBe("draft");
    expect(local.getItem("meshrouter:gate-session")).toBeNull();
    expect(reload).not.toHaveBeenCalled();

    // A new time limit moves the end, not the start, so the data is still this sign-in's.
    info = { ...info, expiresAt: "2026-01-02T00:00:00.000Z" };
    await session.clearEarlierSession();
    expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBe("draft");
    expect(reload).not.toHaveBeenCalled();

    info = {
      ...info,
      createdAt: "2026-01-03T00:00:00.000Z",
      expiresAt: "2026-01-03T08:00:00.000Z",
    };
    await session.clearEarlierSession();
    expect([...local.items.keys()]).toEqual([]);
    expect(deleted).toEqual([`${OLD_KEY}:connection-runtime`]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("clears drafts when an old stored expiry does not match the current session", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({
        email: "a@example.com",
        createdAt: "2026-01-03T00:00:00.000Z",
        expiresAt: "2026-01-03T08:00:00.000Z",
      }),
    );
    local.setItem(`${OLD_KEY}:composer-drafts:v1`, "draft");
    local.setItem("meshrouter:gate-session", "2026-01-02T08:00:00.000Z");

    await session.clearEarlierSession();

    expect([...local.items.keys()]).toEqual([]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("compares the old expiry when the gate sends no start time", async () => {
    let info = { email: "a@example.com", expiresAt: "2026-01-01T08:00:00.000Z" };
    vi.stubGlobal("fetch", async () => Response.json(info));
    await session.clearEarlierSession();
    local.setItem(`${OLD_KEY}:composer-drafts:v1`, "draft");
    await session.clearEarlierSession();
    expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBe("draft");
    expect(local.getItem("meshrouter:gate-session")).toBe("2026-01-01T08:00:00.000Z");
    expect(reload).not.toHaveBeenCalled();

    info = { ...info, expiresAt: "2026-01-02T08:00:00.000Z" };
    await session.clearEarlierSession();
    expect([...local.items.keys()]).toEqual([]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps the startup answer, so the name and the warning need no more questions", async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        email: "a@example.com",
        createdAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2026-01-02T00:00:00.000Z",
        endsAt: "2026-01-01T08:00:00.000Z",
      }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(session.checkedSession()).toBeNull();
    await session.clearEarlierSession();
    expect(session.checkedSession()).toEqual({
      email: "a@example.com",
      endsAt: "2026-01-01T08:00:00.000Z",
    });
    session.forgetCheckedSession();
    expect(session.checkedSession()).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("removes the Firebase sign-in on explicit sign-out", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
    await session.signOut();
    expect((await import("./wipe")).sessionJustEnded()).toBe(false);
    expect(deleted).toContain("firebaseLocalStorageDb");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps everything when the gate refuses to sign out", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
    local.setItem(`${OLD_KEY}:composer-drafts:v1`, "draft");
    await expect(session.signOut()).rejects.toThrow("500");
    expect(local.getItem(`${OLD_KEY}:composer-drafts:v1`)).toBe("draft");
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
