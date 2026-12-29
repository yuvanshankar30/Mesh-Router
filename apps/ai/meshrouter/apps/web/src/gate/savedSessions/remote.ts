// The saved chat list in the gate: `GET /gate/saved` and `POST /gate/saved`.
import { reloadSignedOut } from "../session";
import { keyOf, type Computer, type SavedSession, type SessionStatus, type WriteOp } from "./logic";

/** What the gate takes in one POST. */
export const MAX_ENTRIES = 50;
export const MAX_BYTES = 128 * 1024;
// One request at a time, so one that never ends would stop all saving until a reload.
const TIMEOUT_MS = 30_000;

const FIELDS = [
  "sessionId",
  "computer",
  "title",
  "status",
  "provider",
  "accountLabel",
  "createdAt",
  "updatedAt",
  "summary",
] as const satisfies ReadonlyArray<keyof SavedSession>;
const STATUSES = new Set<string>([
  "working",
  "waiting",
  "ready",
  "failed",
] satisfies SessionStatus[]);

/** A row as the gate keeps it, with only its fields: the gate refuses a row with any other. */
function rowOf(value: unknown): SavedSession | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (!FIELDS.every((field) => typeof row[field] === "string")) return null;
  if (!STATUSES.has(row.status as string)) return null;
  if (keyOf(`${row.computer as string}_${row.sessionId as string}`) === null) return null;
  if (
    !Number.isFinite(Date.parse(row.createdAt as string)) ||
    !Number.isFinite(Date.parse(row.updatedAt as string))
  )
    return null;
  return Object.fromEntries(FIELDS.map((field) => [field, row[field]])) as unknown as SavedSession;
}

export type ReadAnswer =
  | { readonly kind: "rows"; readonly rows: SavedSession[] }
  | { readonly kind: "signed-out" }
  | { readonly kind: "failed"; readonly code: string };

/** The signed-in person's rows. Malformed ones are left out. */
export async function readSaved(
  send: typeof fetch,
  known: ReadonlySet<Computer>,
): Promise<ReadAnswer> {
  let response: Response;
  try {
    response = await send("/gate/saved", {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "failed", code: "offline" };
  }
  if (response.status === 401) {
    await reloadSignedOut();
    return { kind: "signed-out" };
  }
  if (!response.ok) return { kind: "failed", code: String(response.status) };
  try {
    const { rows } = (await response.json()) as { rows?: unknown };
    if (!Array.isArray(rows)) return { kind: "failed", code: "unreadable" };
    return {
      kind: "rows",
      rows: rows
        .map(rowOf)
        .filter((row): row is SavedSession => row !== null && known.has(row.computer)),
    };
  } catch {
    return { kind: "failed", code: "unreadable" };
  }
}

const bodyOf = (ops: ReadonlyArray<WriteOp>) =>
  JSON.stringify({
    upsert: ops.flatMap((op) => (op.session ? [op.session] : [])),
    remove: ops.flatMap((op) => (op.session ? [] : (keyOf(op.id) ?? []))),
  });

const bytes = (text: string) => new TextEncoder().encode(text).length;

/**
 * Splits writes into POSTs within the gate's limits. Writes for a computer that isn't in `known`
 * are left out: the gate refuses the whole POST for one of them.
 */
export function batchesOf(ops: ReadonlyArray<WriteOp>, known: ReadonlySet<Computer>): WriteOp[][] {
  const batches: WriteOp[][] = [];
  let batch: WriteOp[] = [];
  let computer: Computer | undefined;
  let size = bytes(bodyOf([]));
  for (const op of ops) {
    const key = keyOf(op.id);
    if (key === null || !known.has(key.computer)) continue;
    if (
      op.session &&
      (op.session.computer !== key.computer || op.session.sessionId !== key.sessionId)
    )
      continue;
    // One computer per request, so removing one never rejects another one's writes.
    const length = bytes(JSON.stringify(op.session ?? key)) + 1;
    if (
      batch.length > 0 &&
      (computer !== key.computer || batch.length === MAX_ENTRIES || size + length > MAX_BYTES)
    ) {
      batches.push(batch);
      batch = [];
      size = bytes(bodyOf([]));
    }
    computer = key.computer;
    size += length;
    batch.push(op);
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

export type WriteAnswer = "written" | "unknown-computer" | "signed-out" | "failed";

export async function writeSaved(
  send: typeof fetch,
  ops: ReadonlyArray<WriteOp>,
): Promise<WriteAnswer> {
  let response: Response;
  try {
    response = await send("/gate/saved", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bodyOf(ops),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return "failed";
  }
  if (response.ok) return "written";
  if (response.status === 401) {
    await reloadSignedOut();
    return "signed-out";
  }
  if (response.status === 404) return "unknown-computer";
  return "failed";
}
