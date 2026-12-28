/** Small readers for the untyped JSON that both programs and the providers send. */
export type Json = Record<string, unknown>;

export const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const record = (value: unknown): Json => (isRecord(value) ? value : {});

export const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

export const records = (value: unknown): ReadonlyArray<Json> => list(value).filter(isRecord);

export const text = (value: unknown): string => (typeof value === "string" ? value : "");

export const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

export const parseJson = (source: string): unknown => {
  try {
    return JSON.parse(source);
  } catch {
    return undefined;
  }
};
