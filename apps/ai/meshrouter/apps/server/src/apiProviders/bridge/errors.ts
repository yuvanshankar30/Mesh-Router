/** Provider failures as the sentence and status each program should see. */
import { isRecord, parseJson, record, text } from "./json.ts";

export interface BridgeFailure {
  readonly status: number;
  readonly message: string;
  readonly contextTooLong: boolean;
  readonly retryAfter?: number | undefined;
}

/** Sending the same request again would fail the same way. */
export const isFinalFailure = (failure: BridgeFailure): boolean =>
  failure.contextTooLong || [400, 403, 404, 413, 422].includes(failure.status);

/** The provider's own name for the error, where it gives one. */
export const providerCode = (parsed: unknown): string => {
  const body = record(Array.isArray(parsed) ? parsed[0] : parsed);
  const error = isRecord(body.error) ? body.error : body;
  return [error.code, error.type, error.status]
    .filter((part) => typeof part === "string")
    .join(" ");
};

export const redact = (value: string, secrets: ReadonlyArray<string>): string =>
  secrets.reduce(
    (result, secret) => (secret.length >= 4 ? result.replaceAll(secret, "[key]") : result),
    value,
  );

/** The sentence inside a provider's error body, or the body itself. */
export const providerMessage = (body: string): string => {
  const parsed = parseJson(body);
  if (!isRecord(parsed)) {
    const first = Array.isArray(parsed) ? record(parsed[0]) : {};
    return text(record(first.error).message) || body.trim();
  }
  return (
    text(record(parsed.error).message) ||
    text(parsed.error) ||
    text(parsed.message) ||
    text(parsed.msg) ||
    text(parsed.detail) ||
    body.trim()
  );
};

const CONTEXT_TOO_LONG = new RegExp(
  [
    "context.{0,20}(length|window|size)",
    "(prompt|input) is too long",
    "too many (input )?tokens",
    "reduce the length",
    // Gemini, xAI, Moonshot, Z.ai and Qwen, in that order.
    "input token count.{0,40}exceeds",
    "maximum prompt length",
    "exceeded model token limit",
    "prompt exceeds max length",
    "range of input length",
  ].join("|"),
  "i",
);

const KEY = "(api.?key|credentials?)\\b";
const KEY_REJECTED = new RegExp(
  [
    `\\b(invalid|incorrect|wrong|missing|expired|no|bad)\\b.{0,20}\\b${KEY}`,
    `\\b${KEY}.{0,20}\\b(invalid|incorrect|wrong|missing|expired|revoked|disabled|required|not (valid|found|provided))`,
  ].join("|"),
  "i",
);

export const retryAfterSeconds = (header: string | undefined, now: number): number | undefined => {
  if (!header) return undefined;
  const seconds = /^\d+(\.\d+)?$/.test(header.trim())
    ? Number(header)
    : (Date.parse(header) - now) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : undefined;
};

export const providerFailure = (input: {
  readonly provider: string;
  readonly status: number;
  /** Provider text; the key is removed here. */
  readonly detail: string;
  /** From `providerCode`. */
  readonly code?: string | undefined;
  readonly secrets: ReadonlyArray<string>;
  readonly retryAfter?: number | undefined;
}): BridgeFailure => {
  const { provider, status, code: named = "" } = input;
  const detail = redact(input.detail, input.secrets).slice(0, 500);
  const fail = (code: number, message: string, contextTooLong = false): BridgeFailure => ({
    status: code,
    message,
    contextTooLong,
    ...(input.retryAfter === undefined ? {} : { retryAfter: input.retryAfter }),
  });
  // 403, not 401: a 401 makes the program ask the person to sign in, which cannot help.
  // Gemini and xAI answer a bad key with 400, and Z.ai with 200.
  if (
    status === 401 ||
    status === 403 ||
    ((status === 400 || status === 200) &&
      (/api_key/i.test(named) ||
        // A tool can be called create_api_key without anything being wrong with the key.
        (KEY_REJECTED.test(detail) && !/function|schema|\btools?\b/i.test(detail))))
  ) {
    return fail(403, `${provider} rejected the API key. Change it under Manage account.`);
  }
  if (status === 402) return fail(403, `${provider} says this account has no credit left.`);
  const tooLong =
    [400, 413, 422, 200].includes(status) &&
    (CONTEXT_TOO_LONG.test(detail) || /context_(length|size|window)/i.test(named));
  const kept = status >= 400 && status < 600 ? status : 502;
  const said = status < 400 ? "reported an error" : `answered ${status}`;
  return fail(kept, `${provider} ${said}${detail ? `: ${detail}` : "."}`, tooLong);
};

export const unreachable = (provider: string): BridgeFailure => ({
  status: 502,
  message: `Couldn't reach ${provider}.`,
  contextTooLong: false,
});

export const tooSlow = (provider: string): BridgeFailure => ({
  status: 502,
  message: `${provider} took too long to answer.`,
  contextTooLong: false,
});

export const cutOff = (provider: string): BridgeFailure => ({
  status: 502,
  message: `${provider} stopped before the reply was finished.`,
  contextTooLong: false,
});

/** 400, so that Codex shows it instead of paying for the same refusal five more times. */
export const filtered = (provider: string): BridgeFailure => ({
  status: 400,
  message: `${provider} stopped this answer because of its content filter.`,
  contextTooLong: false,
});

export const anthropicErrorType = (status: number): string => {
  if (status === 400 || status === 413 || status === 422) return "invalid_request_error";
  if (status === 401) return "authentication_error";
  if (status === 403) return "permission_error";
  if (status === 404) return "not_found_error";
  if (status === 429) return "rate_limit_error";
  if (status === 503 || status === 529) return "overloaded_error";
  return "api_error";
};
