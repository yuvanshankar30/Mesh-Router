import { batchesOf, readSaved, writeSaved } from "./remote";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  computerFromUrl,
  DAILY_WRITE_CAP,
  deletedIds,
  documentId,
  LISTED_MAX,
  looksSecret,
  newestSessions,
  offlineSessions,
  rereadDelay,
  safeText,
  summaryOf,
  WriteScheduler,
  type Computer,
  type LiveComputer,
  type SavedSession,
} from "./logic";

const session = (patch: Partial<SavedSession> = {}): SavedSession => ({
  sessionId: "t1",
  title: "Fix the build",
  status: "working",
  computer: "pc",
  provider: "codex",
  accountLabel: "Codex",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  summary: "Fix the build",
  ...patch,
});

const storage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
};

const T = Date.parse("2026-12-26T10:00:00Z");

function flush(scheduler: WriteScheduler, now: number) {
  const ops = scheduler.take(now);
  for (const op of ops) scheduler.settle(op, true, now);
  return ops;
}

describe("change detector and limits", () => {
  it("debounces, skips identical content and ignores updatedAt", () => {
    const scheduler = new WriteScheduler(new Map(), storage());
    scheduler.upsert("a", session(), T);
    scheduler.upsert("a", session(), T + 4_000);
    expect(flush(scheduler, T + 4_999)).toEqual([]);
    expect(flush(scheduler, T + 5_000)).toHaveLength(1);
    scheduler.upsert("a", session({ updatedAt: "2026-12-02T00:00:00.000Z" }), T + 60_000);
    expect(scheduler.nextDelay(T + 60_000)).toBeNull();
  });

  it("writes a thread once per 30 s, except when it reaches a final status", () => {
    const scheduler = new WriteScheduler(new Map(), storage());
    scheduler.upsert("a", session(), T);
    flush(scheduler, T + 5_000);
    scheduler.upsert("a", session({ title: "Renamed" }), T + 6_000);
    expect(flush(scheduler, T + 34_999)).toEqual([]);
    expect(flush(scheduler, T + 35_000)).toHaveLength(1);
    scheduler.upsert("a", session({ title: "Renamed", status: "ready" }), T + 36_000);
    expect(flush(scheduler, T + 41_000)).toHaveLength(1);
  });

  it("keeps the stored createdAt and waits before retrying a failed write", () => {
    const scheduler = new WriteScheduler(new Map([["a", session()]]), storage());
    scheduler.upsert("a", session({ title: "New", createdAt: "2027-01-01T00:00:00.000Z" }), T);
    const [op] = scheduler.take(T + 5_000);
    expect(op?.session?.createdAt).toBe(session().createdAt);
    scheduler.settle(op!, false, T + 5_000);
    expect(scheduler.take(T + 64_999)).toEqual([]);
    expect(scheduler.take(T + 65_000)).toHaveLength(1);
  });

  it("stops at the daily cap, counts across reloads and resumes the next day", () => {
    const counter = storage();
    const first = new WriteScheduler(new Map(), counter);
    for (let i = 0; i < DAILY_WRITE_CAP + 5; i++) first.upsert(`${i}`, session(), T);
    expect(flush(first, T + 5_000)).toHaveLength(DAILY_WRITE_CAP);
    const reloaded = new WriteScheduler(new Map(), counter);
    reloaded.upsert("x", session(), T + 10_000);
    expect(flush(reloaded, T + 60_000)).toEqual([]);
    expect(flush(reloaded, T + 24 * 3_600_000)).toHaveLength(1);
  });

  it("counts only writes that arrived against the daily cap", () => {
    const scheduler = new WriteScheduler(new Map(), storage());
    for (let i = 0; i < DAILY_WRITE_CAP; i++) scheduler.upsert(`${i}`, session(), T);
    for (const op of scheduler.take(T + 5_000)) scheduler.settle(op, false, T + 5_000);
    expect(flush(scheduler, T + 65_000)).toHaveLength(DAILY_WRITE_CAP);
    scheduler.upsert("x", session(), T + 70_000);
    expect(flush(scheduler, T + 80_000)).toEqual([]);
  });

  it("saves no more chats than the gate lists, so a reload writes nothing again", () => {
    const row = (index: number, patch: Partial<SavedSession> = {}) => {
      const updatedAt = new Date(T + index * 1_000).toISOString();
      return [`pc_${index}`, session({ sessionId: String(index), updatedAt, ...patch })] as const;
    };
    const live = new Map(Array.from({ length: 5_000 }, (_, index) => row(index)));
    const first = newestSessions(live, new Map());
    expect(first.size).toBe(LISTED_MAX);
    expect(first.has("pc_4000")).toBe(true);
    expect(first.has("pc_3999")).toBe(false);

    // What the gate gives back after a reload. A chat that is used again counts as new.
    const listed = new Map(first);
    live.set(...row(3, { updatedAt: new Date(T + 9_000_000).toISOString() }));
    const next = newestSessions(live, listed);
    expect([...next.keys()].filter((id) => !listed.has(id))).toEqual(["pc_3"]);
  });

  it("deletes only what was stored", () => {
    const scheduler = new WriteScheduler(new Map([["a", session()]]), storage());
    scheduler.upsert("b", session(), T);
    scheduler.remove("b", T);
    scheduler.remove("a", T);
    expect(flush(scheduler, T + 5_000)).toEqual([{ id: "a", session: null }]);
    expect(scheduler.saved.size).toBe(0);
  });
});

describe("secret filter", () => {
  it.each([
    "use sk-ant-REDACTED",
    "ghp_abcdefghij0123456789",
    "AIzaSyA1234567890abcdefghijk",
    "password: hunter22",
    "the token is abc123def",
    "eyJhbGciOiJI.eyJzdWIiOiIx.sig",
    "postgres://admin:hunter2@db/x",
    "key 9f86d081884c7d659a2feaa0c55ad015",
    "glpat-AbCdEf123456789012",
    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    "post to hooks.slack.com/services/T0/B0/x",
    "my db password hunter2 fix login",
  ])("drops %s", (text) => {
    expect(looksSecret(text)).toBe(true);
    expect(summaryOf(text)).toBe("");
    expect(safeText(text, 200)).toBe("");
  });

  it("keeps ordinary titles, cut short and without code", () => {
    expect(summaryOf("Add a password reset page\nmore")).toBe("Add a password reset page");
    expect(summaryOf("é ".repeat(200))).toHaveLength(280);
    expect(safeText(`a${"😀".repeat(200)}`, 200)).toBe(`a${"😀".repeat(99)}`);
    expect(summaryOf("const a = () => 1")).toBe("");
  });
});

describe("merge", () => {
  it("maps only computers behind the gate and safe ids", () => {
    expect(computerFromUrl("https://meshrouter.example.com/env/pc/")).toBe("pc");
    expect(computerFromUrl("https://meshrouter.example.com/env/lab-2/")).toBe("lab-2");
    expect(computerFromUrl("https://meshrouter.example.com/env/Not%20one/")).toBeNull();
    expect(computerFromUrl("https://meshrouter.example.com/")).toBeNull();
    expect(documentId("mac", "thread:import:ab12")).toBe("mac_thread:import:ab12");
    expect(documentId("mac", "a/b")).toBeNull();
  });

  it("shows offline sessions only when no live row covers them", () => {
    const saved = [
      session(),
      session({ sessionId: "t2" }),
      session({ sessionId: "meshrouter", computer: "mac" }),
    ];
    const rows = offlineSessions(saved, new Set<Computer>(["pc"]), new Set(["t2"]));
    expect(rows.map((row) => row.sessionId)).toEqual(["t1"]);
  });

  it("deletes threads gone from a connected computer, sparing held-back ones", () => {
    const saved = new Map([
      ["gone", session({ sessionId: "gone" })],
      ["kept", session({ sessionId: "kept" })],
      ["offline", session({ sessionId: "m", computer: "mac" })],
    ]);
    const live = (patch: Partial<LiveComputer>) =>
      new Map<Computer, LiveComputer>([
        [
          "pc",
          {
            present: new Set(["kept"]),
            removed: new Set(),
            olderSettledBefore: null,
            ...patch,
          },
        ],
      ]);
    expect(deletedIds(saved, live({}))).toEqual(["gone"]);
    const older = { olderSettledBefore: "2026-12-10T00:00:00.000Z" };
    expect(deletedIds(saved, live(older))).toEqual([]);
    expect(deletedIds(saved, live({ ...older, removed: new Set(["gone"]) }))).toEqual(["gone"]);
    // Settling updates a thread after its last activity, which is what the line goes by.
    saved.set("gone", session({ sessionId: "gone", updatedAt: "2026-12-17T00:00:00.000Z" }));
    expect(deletedIds(saved, live(older))).toEqual([]);
  });
});

describe("reread", () => {
  it("waits out a short drop and keeps ten minutes between reads", () => {
    const now = 10_000_000;
    expect(rereadDelay(now, now, 0)).toBe(30_000);
    expect(rereadDelay(now, now - 30_000, 0)).toBe(0);
    expect(rereadDelay(now, now - 30_000, now - 60_000)).toBe(540_000);
  });
});

describe("saved chats at the gate", () => {
  const own = session({ computer: "lab-2", sessionId: "one_two" });
  const known = new Set(["lab-2"]);
  const op = { id: "lab-2_one_two", session: own };

  it("ignores unknown computers on read and sends only listed computers", async () => {
    const send = vi.fn(async () => Response.json({ rows: [own, session()] }));
    expect(await readSaved(send, known)).toEqual({ kind: "rows", rows: [own] });
    expect(batchesOf([op, { id: "pc_t1", session: session() }], known)).toEqual([[op]]);
  });

  it("keeps each computer separate when a 404 rejects the whole batch", async () => {
    const other = { id: "pc_t1", session: session() };
    const batches = batchesOf([op, other], new Set(["lab-2", "pc"]));
    expect(batches).toEqual([[op], [other]]);
    const refused = async () => Response.json({ error: "unknown_computer" }, { status: 404 });
    expect(await writeSaved(refused, [op])).toBe("unknown-computer");
  });

  it("treats a full minute and a silent gate as a failure to try again", async () => {
    const full = async () => Response.json({ error: "rate_limited" }, { status: 429 });
    expect(await readSaved(full, known)).toEqual({ kind: "failed", code: "429" });
    expect(await writeSaved(full, [op])).toBe("failed");

    const giveUp = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(giveUp.signal);
    try {
      const silent: typeof fetch = (_url, init) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new Error("timeout"))),
        );
      const waiting = Promise.all([readSaved(silent, known), writeSaved(silent, [op])]);
      expect(timeout).toHaveBeenCalledTimes(2);
      giveUp.abort();
      expect(await waiting).toEqual([{ kind: "failed", code: "offline" }, "failed"]);
    } finally {
      timeout.mockRestore();
    }
  });

  it("posts removals and upserts within both limits, including escaped characters", async () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({
      id: "lab-2_" + index,
      session: {
        ...own,
        sessionId: String(index),
        title: "\u0001".repeat(200),
        summary: "\u0001".repeat(280),
      },
    }));
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const batches = batchesOf([...rows, { ...op, session: null }], known);
    for (const batch of batches) expect(await writeSaved(send, batch)).toBe("written");
    expect(batches.flat()).toHaveLength(101);
    for (const [url, init] of send.mock.calls) {
      expect(url).toBe("/gate/saved");
      expect(init?.method).toBe("POST");
      expect(new TextEncoder().encode(String(init?.body)).length).toBeLessThanOrEqual(128 * 1024);
      const body = JSON.parse(String(init?.body));
      expect(body.upsert.length + body.remove.length).toBeLessThanOrEqual(50);
    }
    expect(JSON.parse(String(send.mock.calls.at(-1)?.[1]?.body)).remove).toEqual([
      { computer: "lab-2", sessionId: "one_two" },
    ]);
  });
});
