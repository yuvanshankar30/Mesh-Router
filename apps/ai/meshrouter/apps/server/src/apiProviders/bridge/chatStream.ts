/** Reads a Chat Completions reply, streamed or whole, into text, reasoning and tool calls. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- ids for calls the provider left unnamed.
import * as NodeCrypto from "node:crypto";

import type { ToolCall } from "./chatRequest.ts";
import { count, isRecord, parseJson, record, records, text, type Json } from "./json.ts";

export interface Usage {
  /** Prompt tokens not read from the cache. */
  readonly input: number;
  readonly cached: number;
  readonly output: number;
  readonly reasoning: number;
}

export interface ChatDelta {
  readonly type: "text" | "reasoning";
  readonly text: string;
}

/** "length" and "filtered" stopped the answer early; everything else ended it. */
export type Finish = "done" | "length" | "filtered";

export interface ChatResult {
  /** Arguments are the provider's own text, which may not be valid JSON. */
  readonly calls: ReadonlyArray<ToolCall>;
  readonly finish: Finish;
  readonly usage: Usage;
  readonly details?: ReadonlyArray<unknown> | undefined;
  readonly extras?: Readonly<Record<string, unknown>> | undefined;
}

const NO_USAGE: Usage = { input: 0, cached: 0, output: 0, reasoning: 0 };

export const readUsage = (value: unknown): Usage => {
  const usage = record(value);
  const prompt = count(usage.prompt_tokens);
  const completion = count(usage.completion_tokens);
  // Some providers count reasoning only in the total.
  const output = Math.max(completion, prompt > 0 ? count(usage.total_tokens) - prompt : 0);
  const cached = Math.min(
    prompt,
    count(record(usage.prompt_tokens_details).cached_tokens) ||
      count(usage.prompt_cache_hit_tokens),
  );
  return {
    input: prompt - cached,
    cached,
    output,
    reasoning:
      count(record(usage.completion_tokens_details).reasoning_tokens) || output - completion,
  };
};

/**
 * Undefined when the provider broke off, which must never look like an ending. A reason nobody
 * knows ends a reply that has something in it.
 */
const readFinish = (reason: string, empty: boolean): Finish | undefined => {
  // vLLM stops a model that repeats itself with "repetition".
  if (/^(length|model_length|model_context_window_exceeded|repetition)$/.test(reason)) {
    return "length";
  }
  if (/^(content_filter|sensitive)/.test(reason)) return "filtered";
  if (/^(network_error|insufficient_system_resource|abort(ed)?|error)$/.test(reason)) {
    return undefined;
  }
  // Gemini's "function_call_filter: MALFORMED_FUNCTION_CALL", for a call it could not write.
  if (/^function_call_filter|malformed_function_call/i.test(reason)) return undefined;
  const known = /^(stop|tool_calls|function_call|end_turn|tool_use|eos|stop_sequence)$/i;
  return empty && !known.test(reason) ? undefined : "done";
};

/** Text or reasoning in one content part. Mistral puts its reasoning in a list of its own. */
const partDelta = (part: Json): ChatDelta =>
  part.type === "thinking"
    ? {
        type: "reasoning",
        text:
          text(part.thinking) ||
          records(part.thinking)
            .map((piece) => text(piece.text))
            .join(""),
      }
    : { type: "text", text: text(part.text) };

/** The provider's error inside a chunk or a 200 reply, if it is one. */
export const chunkError = (chunk: Json): string | undefined => {
  const error = chunk.error;
  if (isRecord(error)) return text(error.message) || JSON.stringify(error);
  if (typeof error === "string" && error) return error;
  if (chunk.success === false) return text(chunk.msg) || text(chunk.message) || "request failed";
  return undefined;
};

interface PendingCall {
  index: number | undefined;
  id: string;
  name: string;
  args: string;
  extra: unknown;
}

/**
 * Whether a piece without an id begins a call of its own. A name alone does not say so: some
 * providers repeat it in every piece of one call.
 */
const startsAnother = (open: PendingCall, fn: Json): boolean => {
  const name = text(fn.name);
  if (!name || !open.name) return false;
  if (name !== open.name) return true;
  return Boolean(fn.arguments) && open.args.endsWith("}") && isRecord(parseJson(open.args));
};

/** `earlierIds` are the call ids already in the chat. */
export const makeChatCollector = (earlierIds: Iterable<string> = []) => {
  const calls: Array<PendingCall> = [];
  const details: Array<Json> = [];
  let finish = "";
  let answered = false;
  let usage = NO_USAGE;

  const findCall = (piece: Json): PendingCall => {
    const index = typeof piece.index === "number" ? piece.index : undefined;
    const id = text(piece.id);
    const sameCall = (call: PendingCall) => !id || !call.id || call.id === id;
    const found =
      index !== undefined
        ? calls.findLast((call) => call.index === index && sameCall(call))
        : id
          ? calls.find((call) => call.id === id)
          : // Neither an index nor an id: more of the call that is open.
            calls.at(-1);
    if (found && (id || !startsAnother(found, record(piece.function)))) return found;
    const call: PendingCall = { index, id: "", name: "", args: "", extra: undefined };
    calls.push(call);
    return call;
  };

  // OpenRouter streams each detail in pieces that share an index and a type.
  const addDetail = (piece: Json) => {
    const open = details.findLast(
      (detail) => detail.index === piece.index && detail.type === piece.type,
    );
    if (!open || piece.index === undefined) {
      details.push({ ...piece });
      return;
    }
    for (const [key, value] of Object.entries(piece)) {
      if ((key === "text" || key === "summary" || key === "data") && typeof value === "string") {
        open[key] = text(open[key]) + value;
      } else if (value !== null) {
        open[key] = value;
      }
    }
  };

  return {
    feed(chunk: Json): Array<ChatDelta> {
      if (isRecord(chunk.usage)) usage = readUsage(chunk.usage);
      const choice = records(chunk.choices)[0];
      if (!choice) return [];
      // A whole reply has `message` where a chunk has `delta`.
      const delta = record(choice.delta ?? choice.message);
      const out: Array<ChatDelta> = [];
      const reasoning = text(delta.reasoning_content) || text(delta.reasoning);
      if (reasoning) out.push({ type: "reasoning", text: reasoning });
      const parts = Array.isArray(delta.content)
        ? records(delta.content).map(partDelta)
        : [{ type: "text" as const, text: text(delta.content) }];
      parts.push({ type: "text", text: text(delta.refusal) });
      out.push(...parts.filter((part) => part.text));
      answered ||= out.some((part) => part.type === "text");
      for (const detail of records(delta.reasoning_details)) addDetail(detail);
      for (const piece of records(delta.tool_calls)) {
        const call = findCall(piece);
        const fn = record(piece.function);
        call.id ||= text(piece.id);
        call.name ||= text(fn.name);
        if (typeof fn.arguments === "string") call.args += fn.arguments;
        else if (isRecord(fn.arguments)) call.args = JSON.stringify(fn.arguments);
        if (piece.extra_content !== undefined) call.extra = piece.extra_content;
      }
      finish = text(choice.finish_reason) || finish;
      return out;
    },

    /** Undefined when the reply stopped before the provider said it was finished. */
    end(): ChatResult | undefined {
      const ending = finish ? readFinish(finish, !answered && calls.length === 0) : undefined;
      if (!ending) return undefined;
      const used = new Set(earlierIds);
      const named = calls
        // A call that was cut off must not run with half its arguments.
        .filter((call) => call.name && (ending === "done" || isRecord(parseJson(call.args))))
        .map((call) => {
          // Claude Code drops a call, and its result, whose id the chat already has.
          const id =
            call.id && !used.has(call.id)
              ? call.id
              : `call_${NodeCrypto.randomUUID().replaceAll("-", "")}`;
          used.add(id);
          return { ...call, id };
        });
      const extras = named.filter((call) => call.extra !== undefined);
      return {
        calls: named.map((call) => ({
          id: call.id,
          name: call.name,
          // Broken JSON goes on as it is: both programs refuse it and tell the model why.
          args: call.args || "{}",
        })),
        finish: ending,
        usage,
        ...(details.length > 0 ? { details } : {}),
        ...(extras.length > 0
          ? { extras: Object.fromEntries(extras.map((call) => [call.id, call.extra])) }
          : {}),
      };
    },
  };
};
