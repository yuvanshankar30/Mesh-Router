/**
 * What happens to an answer between the provider and the program: a repeated key is taken out, and
 * text ends at a `stop` string the provider did not honour.
 */
import type { ChatDelta, ChatResult } from "./chatStream.ts";
import { redact } from "./errors.ts";

/** How much of the end could be the start of one of the needles, still to be finished. */
const openEnd = (value: string, needles: ReadonlyArray<string>): number => {
  let keep = Math.min(value.length, Math.max(0, ...needles.map((needle) => needle.length - 1)));
  while (keep > 0 && !needles.some((needle) => needle.startsWith(value.slice(-keep)))) keep -= 1;
  return keep;
};

/**
 * Answers may hold any word, and a local program's made-up key can be one ("ollama"). Real keys
 * are longer than this.
 */
const MIN_ANSWER_KEY = 16;

/** The key as it is taken out of an answer, or nothing for one that may be an ordinary word. */
export const answerSecrets = (key: string): ReadonlyArray<string> =>
  key.length >= MIN_ANSWER_KEY ? [key] : [];

/** The same JSON with the key taken out of every string in it. */
export const redactJson = <A>(value: A, secrets: ReadonlyArray<string>): A =>
  secrets.length === 0
    ? value
    : JSON.parse(JSON.stringify(value), (_, part: unknown) =>
        typeof part === "string" ? redact(part, secrets) : part,
      );

/**
 * Takes the key out of text that is relayed as it arrives, also when it comes in two pieces. Only
 * what could be the start of the key is held back, so nothing else is delayed.
 */
const keyFilter = (key: string) => {
  const secrets = answerSecrets(key);
  let held = "";
  return {
    push(piece: string): string {
      const seen = redact(held + piece, secrets);
      const keep = openEnd(seen, secrets);
      held = seen.slice(seen.length - keep);
      return seen.slice(0, seen.length - keep);
    },
    end(): string {
      const rest = held;
      held = "";
      return rest;
    },
  };
};

/** The same for bytes: one character per byte, so the rest of the stream stays as it was. */
export const keyByteFilter = (key: string) => {
  const filter = keyFilter(Buffer.from(key, "utf8").toString("latin1"));
  return {
    push: (bytes: Buffer) => Buffer.from(filter.push(bytes.toString("latin1")), "latin1"),
    end: () => Buffer.from(filter.end(), "latin1"),
  };
};

/** Ends text where the provider would have, for one that does not take `stop`. */
const stopFilter = (stops: ReadonlyArray<string>) => {
  let held = "";
  let stopped = false;
  return {
    stopped: () => stopped,
    push(piece: string): string {
      if (stopped) return "";
      const seen = held + piece;
      const found = stops.map((stop) => seen.indexOf(stop)).filter((at) => at >= 0);
      if (found.length > 0) {
        stopped = true;
        held = "";
        return seen.slice(0, Math.min(...found));
      }
      const keep = openEnd(seen, stops);
      held = seen.slice(seen.length - keep);
      return seen.slice(0, seen.length - keep);
    },
    end(): string {
      const rest = held;
      held = "";
      return rest;
    },
  };
};

/** For a translated answer, whose text and reasoning arrive in small pieces. */
export const makeAnswerFilter = (key: string, stops: ReadonlyArray<string>) => {
  const keys = keyFilter(key);
  const stop = stopFilter(stops);
  let type: ChatDelta["type"] = "text";

  const pieces = (text: string): Array<ChatDelta> => (text === "" ? [] : [{ type, text }]);
  /** What was held back turned out to be ordinary text. */
  const end = () => pieces(keys.push(type === "text" ? stop.end() : "") + keys.end());

  return {
    push(delta: ChatDelta): Array<ChatDelta> {
      if (stop.stopped()) return [];
      const out = delta.type === type ? [] : end();
      type = delta.type;
      out.push(...pieces(keys.push(type === "text" ? stop.push(delta.text) : delta.text)));
      return out;
    },
    end,
    finish(result: ChatResult): ChatResult {
      const { calls, details, extras } = result;
      return {
        ...result,
        // Whatever came after the stop string would not have been written.
        ...(stop.stopped()
          ? { calls: [], extras: undefined, finish: "done" }
          : redactJson({ calls, ...(extras ? { extras } : {}) }, answerSecrets(key))),
        ...(details ? { details: redactJson(details, answerSecrets(key)) } : {}),
      };
    },
  };
};
