/** The saved chat list: what the web app shows of a computer's chats while it is offline. */

export interface SavedRow {
  sessionId: string;
  computer: string;
  title: string;
  status: "working" | "waiting" | "ready" | "failed";
  provider: string;
  accountLabel: string;
  createdAt: string;
  updatedAt: string;
  summary: string;
}
export type SavedKey = Pick<SavedRow, "computer" | "sessionId">;
export type SavedChange = { upsert: SavedRow[]; remove: SavedKey[] };

const upTo = (max: number) => (text: string) => text.length <= max;
const isId = (text: string) => /^[A-Za-z0-9_.:%~!*'()-]{1,300}$/.test(text);
const isTime = (text: string) =>
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?Z$/.test(text) && !Number.isNaN(Date.parse(text));

const KEY: Record<keyof SavedKey, (text: string) => boolean> = {
  sessionId: isId,
  // Whose it is, the gate checks. One nobody has gets the same answer as another person's.
  computer: () => true,
};
const ROW: Record<keyof SavedRow, (text: string) => boolean> = {
  ...KEY,
  title: upTo(200),
  status: (text) => ["working", "waiting", "ready", "failed"].includes(text),
  provider: upTo(50),
  accountLabel: upTo(100),
  createdAt: isTime,
  updatedAt: isTime,
  summary: upTo(280),
};

/** Exactly these fields, all of them text that passes. */
function fits(value: unknown, fields: Record<string, (text: string) => boolean>): boolean {
  if (typeof value !== "object" || value === null) return false;
  const found = value as Record<string, unknown>;
  return (
    Object.keys(found).length === Object.keys(fields).length &&
    Object.entries(fields).every(([name, test]) => {
      const text = Object.hasOwn(found, name) ? found[name] : undefined;
      return typeof text === "string" && test(text);
    })
  );
}

/** The body of `POST /gate/saved`, or null for anything but the agreed shape. */
export function savedChange(body: unknown, max: number): SavedChange | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { upsert = [], remove = [], ...others } = body as Record<string, unknown>;
  if (!Array.isArray(upsert) || !Array.isArray(remove) || Object.keys(others).length > 0)
    return null;
  if (upsert.length + remove.length > max) return null;
  if (!upsert.every((row) => fits(row, ROW)) || !remove.every((key) => fits(key, KEY))) return null;
  return {
    // One form of time, so that the newest can be found by comparing text.
    upsert: (upsert as SavedRow[]).map((row) => ({
      ...row,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    })),
    remove: remove as SavedKey[],
  };
}
