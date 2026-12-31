import type { ThreadListStatus } from "@meshrouter/client-runtime/state/thread-status";

/** A computer's id in the gate's settings. */
export type Computer = string;
export type SessionStatus = "working" | "waiting" | "ready" | "failed";

/** The whole of one row in the gate's saved list; the gate refuses any other field. */
export interface SavedSession {
  readonly sessionId: string;
  readonly title: string;
  readonly status: SessionStatus;
  readonly computer: Computer;
  readonly provider: string;
  readonly accountLabel: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly summary: string;
}

export const DEBOUNCE_MS = 5_000;
export const PER_THREAD_MS = 30_000;
export const RETRY_MS = 60_000;
export const DAILY_WRITE_CAP = 2_000;

// The ids the gate accepts. They have no `_`, so a row's key splits at its first one.
const COMPUTER_ID = /^[a-z][a-z0-9-]{0,31}$/;
const SESSION_ID = /^[A-Za-z0-9_.:%~!*'()-]{1,300}$/;

export function computerFromUrl(url: string | null): Computer | null {
  const found = url && /^https?:\/\/[^/]+\/env\/([a-z][a-z0-9-]{0,31})(?:[/?#]|$)/.exec(url);
  return found ? found[1]! : null;
}

/** Null for a thread id the gate would refuse, which is then never saved. */
export function documentId(computer: Computer, sessionId: string): string | null {
  return SESSION_ID.test(sessionId) ? `${computer}_${sessionId}` : null;
}

/** The computer and thread of a key made by `documentId`, or null for any other text. */
export function keyOf(id: string): { computer: Computer; sessionId: string } | null {
  const at = id.indexOf("_");
  const computer = id.slice(0, at);
  const sessionId = id.slice(at + 1);
  return at > 0 && COMPUTER_ID.test(computer) && SESSION_ID.test(sessionId)
    ? { computer, sessionId }
    : null;
}

const SECRET_PATTERNS = [
  /\b(sk|rk|pk)[-_][A-Za-z0-9_-]{12,}/,
  /\b(gh[pousr]|github_pat|xox[abprs])[-_][A-Za-z0-9_-]{10,}/,
  /\bglpat-[A-Za-z0-9_-]{10,}/,
  /\bhooks\.slack\.com\/services\//,
  /\b(AKIA|ASIA)[A-Z0-9]{12,}/,
  /\bAIza[A-Za-z0-9_-]{20,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /-----BEGIN [A-Z ]*(KEY|CERTIFICATE)/,
  /\bbearer\s+[A-Za-z0-9._~+/-]{12,}/i,
  /(password|passwd|pwd|secret|token|api[_ -]?key|credential)s?["']?\s*([:=]|\bis\b)\s*\S{4,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
  /\b(password|passwd|pwd)\s+(?=\S*\d)\S{6,}/i,
  // An AWS secret key and other base64.
  /(?=[A-Za-z0-9/+]*\d)(?=[A-Za-z0-9/+]*[a-z])(?=[A-Za-z0-9/+]*[A-Z])[A-Za-z0-9/+]{40,}/,
  // Any long run mixing letters and digits.
  /(?=[A-Za-z0-9_+=-]*\d)(?=[A-Za-z0-9_+=-]*[A-Za-z])[A-Za-z0-9_+=-]{32,}/,
];

export const looksSecret = (text: string) => SECRET_PATTERNS.some((pattern) => pattern.test(text));

// The gate counts UTF-16 units. A surrogate pair split by the cut is dropped whole.
const cut = (text: string, max: number) => text.slice(0, max).replace(/[\ud800-\udbff]$/, "");

export function safeText(text: string, max: number): string {
  return looksSecret(text) ? "" : cut(text.trim(), max);
}

/** The first line of the title, or nothing when it looks like code or a secret. */
export function summaryOf(title: string): string {
  const line = title.trim().split("\n", 1)[0]!.replace(/\s+/g, " ");
  return /```|[{};]\s*$|=>/.test(line) || looksSecret(title) ? "" : cut(line, 280);
}

export function sessionStatus(status: ThreadListStatus): SessionStatus {
  switch (status) {
    case "approval":
    case "input":
    case "action":
    case "request":
      return "waiting";
    case "preparing":
    case "working":
    case "waiting":
    case "connecting":
    case "reconnecting":
      return "working";
    case "failed":
    case "limited":
      return "failed";
    case "offline":
    case "ready":
      return "ready";
  }
}

const isFinal = (status: SessionStatus) => status === "ready" || status === "failed";

/** What a change has to touch to be worth a write. `updatedAt` moves on every streamed event. */
export const changeKey = (session: SavedSession) =>
  JSON.stringify([
    session.title,
    session.status,
    session.provider,
    session.accountLabel,
    session.summary,
  ]);

export type WriteOp =
  | { readonly id: string; readonly session: SavedSession }
  | { readonly id: string; readonly session: null };

export interface CapStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const CAP_KEY = "meshrouter.savedSessions.writes";

/** Decides what to write and when: debounced, one write per thread per 30 s, capped per day. */
export class WriteScheduler {
  private readonly pending = new Map<string, WriteOp & { since: number; retryAt: number }>();
  private readonly attemptedAt = new Map<string, number>();

  constructor(
    /** What the gate holds, by `documentId`. */
    readonly saved: Map<string, SavedSession>,
    private readonly storage: CapStorage,
  ) {}

  upsert(id: string, session: SavedSession, now: number): void {
    const stored = this.saved.get(id);
    if (stored !== undefined && changeKey(stored) === changeKey(session)) {
      this.pending.delete(id);
      return;
    }
    const queued = this.pending.get(id);
    const unchanged = queued?.session && changeKey(queued.session) === changeKey(session);
    this.pending.set(id, {
      id,
      // The first createdAt stays once written.
      session: stored ? { ...session, createdAt: stored.createdAt } : session,
      since: unchanged ? queued.since : now,
      retryAt: queued?.retryAt ?? 0,
    });
  }

  remove(id: string, now: number): void {
    if (!this.saved.has(id)) this.pending.delete(id);
    else if (this.pending.get(id)?.session !== null) {
      this.pending.set(id, { id, session: null, since: now, retryAt: 0 });
    }
  }

  private dueAt(entry: WriteOp & { since: number; retryAt: number }): number {
    const final =
      entry.session !== null &&
      isFinal(entry.session.status) &&
      this.saved.get(entry.id)?.status !== entry.session.status;
    const attempted = this.attemptedAt.get(entry.id);
    return Math.max(
      entry.since + DEBOUNCE_MS,
      entry.retryAt,
      final || attempted === undefined ? 0 : attempted + PER_THREAD_MS,
    );
  }

  private written(now: number): { day: string; count: number } {
    const day = new Date(now).toISOString().slice(0, 10);
    try {
      const stored = JSON.parse(this.storage.getItem(CAP_KEY) ?? "null");
      if (stored?.day === day && Number.isInteger(stored.count)) return stored;
    } catch {
      // An unreadable counter starts over.
    }
    return { day, count: 0 };
  }

  /** The writes due now, counted against the daily cap. Report each with `settle`. */
  take(now: number): WriteOp[] {
    const used = this.written(now);
    const due = [...this.pending.values()]
      .filter((entry) => this.dueAt(entry) <= now)
      .slice(0, Math.max(0, DAILY_WRITE_CAP - used.count));
    if (due.length === 0) return [];
    this.storage.setItem(
      CAP_KEY,
      JSON.stringify({ day: used.day, count: used.count + due.length }),
    );
    return due.map(({ id, session }) => {
      this.pending.delete(id);
      this.attemptedAt.set(id, now);
      return { id, session } as WriteOp;
    });
  }

  settle(op: WriteOp, ok: boolean, now: number): void {
    if (!ok) {
      const used = this.written(now);
      this.storage.setItem(
        CAP_KEY,
        JSON.stringify({ day: used.day, count: Math.max(0, used.count - 1) }),
      );
      if (!this.pending.has(op.id)) {
        this.pending.set(op.id, { ...op, since: now, retryAt: now + RETRY_MS });
      }
    } else if (op.session === null) this.saved.delete(op.id);
    else this.saved.set(op.id, op.session);
  }

  /** Milliseconds until the next write is due, or null when nothing waits. */
  nextDelay(now: number): number | null {
    if (this.pending.size === 0) return null;
    if (this.written(now).count >= DAILY_WRITE_CAP) return 3_600_000;
    return Math.max(0, Math.min(...[...this.pending.values()].map((e) => this.dueAt(e))) - now);
  }
}

/** The most rows the gate lists. */
export const LISTED_MAX = 1_000;

/**
 * The live sessions worth saving. Of more than the gate lists, the older ones would never show,
 * and every load would save them again and use up the daily cap.
 */
export function newestSessions(
  sessions: ReadonlyMap<string, SavedSession>,
  saved: ReadonlyMap<string, SavedSession>,
): ReadonlyMap<string, SavedSession> {
  const all = new Map([...saved, ...sessions]);
  if (all.size <= LISTED_MAX) return sessions;
  const cut = [...all.values()]
    .map((session) => session.updatedAt)
    .sort()
    .at(-LISTED_MAX)!;
  return new Map(
    [...sessions].filter(([id, session]) => saved.has(id) || session.updatedAt >= cut),
  );
}

export interface LiveComputer {
  /** Every thread id the computer's complete shell lists. */
  readonly present: ReadonlySet<string>;
  /** Ids it reported removed. */
  readonly removed: { has(id: string): boolean };
  /** Set while the computer holds back settled threads older than this. */
  readonly olderSettledBefore: string | null;
}

const REREAD_AFTER_OFFLINE_MS = 30_000;
const REREAD_GAP_MS = 10 * 60_000;

/** How long until the stored list may be read again: short drops and the free quota both count. */
export function rereadDelay(now: number, offlineSince: number, loadedAt: number): number {
  return Math.max(0, offlineSince + REREAD_AFTER_OFFLINE_MS - now, loadedAt + REREAD_GAP_MS - now);
}

/** Saved documents of connected computers whose thread is gone. */
export function deletedIds(
  saved: ReadonlyMap<string, SavedSession>,
  live: ReadonlyMap<Computer, LiveComputer>,
): string[] {
  const ids: string[] = [];
  for (const [id, session] of saved) {
    const computer = live.get(session.computer);
    if (computer === undefined || computer.present.has(session.sessionId)) continue;
    const before = computer.olderSettledBefore;
    // The line is by when a thread settled, which is not saved. One created after it is not held back.
    if (computer.removed.has(session.sessionId) || before === null || session.createdAt >= before) {
      ids.push(id);
    }
  }
  return ids;
}

/** Saved sessions the list shows: their computer is offline and no live row covers them. */
export function offlineSessions(
  saved: Iterable<SavedSession>,
  offline: ReadonlySet<Computer>,
  listedThreadIds: ReadonlySet<string>,
): SavedSession[] {
  return [...saved]
    .filter((session) => offline.has(session.computer) && !listedThreadIds.has(session.sessionId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
