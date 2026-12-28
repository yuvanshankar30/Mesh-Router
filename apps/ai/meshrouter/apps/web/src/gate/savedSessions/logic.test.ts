import { describe, expect, it } from "vite-plus/test";

import {
  computerFromUrl,
  DAILY_WRITE_CAP,
  deletedIds,
  documentId,
  looksSecret,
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
      session({ sessionId: "t3", computer: "mac" }),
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
