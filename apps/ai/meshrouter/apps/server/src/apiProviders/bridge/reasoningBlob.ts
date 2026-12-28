/**
 * What a provider needs back on the next turn, packed into the opaque field each program returns
 * unchanged (`thinking.signature`, `reasoning.encrypted_content`). The server keeps nothing.
 * The blob comes back from the program's own history, so it is never treated as trusted.
 */
import { isRecord, parseJson, type Json } from "./json.ts";

export interface Carry {
  /** reasoning_content */
  readonly r?: string | undefined;
  /** OpenRouter reasoning_details */
  readonly d?: ReadonlyArray<unknown> | undefined;
  /** Per tool call extra_content, keyed by call id (Gemini thought signatures). */
  readonly x?: Readonly<Record<string, unknown>> | undefined;
}

const PREFIX = "mrv1.";

export const packCarry = (provider: string, carry: Carry): string =>
  PREFIX + Buffer.from(JSON.stringify({ provider, ...carry }), "utf8").toString("base64url");

/** Undefined for anything unreadable or made for another provider. */
export const unpackCarry = (blob: unknown, provider: string): Carry | undefined => {
  if (typeof blob !== "string" || !blob.startsWith(PREFIX)) return undefined;
  const value = parseJson(Buffer.from(blob.slice(PREFIX.length), "base64url").toString("utf8"));
  if (!isRecord(value) || value.provider !== provider) return undefined;
  return {
    ...(typeof value.r === "string" ? { r: value.r } : {}),
    ...(Array.isArray(value.d) ? { d: value.d } : {}),
    ...(isRecord(value.x) ? { x: value.x as Json } : {}),
  };
};

export const mergeCarry = (
  first: Carry | undefined,
  next: Carry | undefined,
): Carry | undefined => {
  if (!first || !next) return first ?? next;
  return {
    ...(first.r !== undefined || next.r !== undefined
      ? { r: (first.r ?? "") + (next.r ?? "") }
      : {}),
    ...(first.d || next.d ? { d: [...(first.d ?? []), ...(next.d ?? [])] } : {}),
    ...(first.x || next.x ? { x: { ...first.x, ...next.x } } : {}),
  };
};
