/**
 * The loopback listener every API account's Claude Code or Codex talks to. It holds each account's
 * key, hands the program a random token instead, and speaks the provider's format upstream.
 */
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date -- a plain node:http proxy; streams, sockets and their timeouts have no Effect form here.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";

import { apiEffortLevels } from "@meshrouter/shared/apiProviders";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as ApiBridge from "../ApiBridge.ts";
import { PI_UNSET_OUTPUT_TOKENS } from "../piAccountFiles.ts";
import { answerSecrets, keyByteFilter, makeAnswerFilter, redactJson } from "./answerFilter.ts";
import {
  anthropicErrorBody,
  anthropicMessage,
  anthropicToChat,
  anthropicToolNames,
  makeAnthropicWriter,
} from "./anthropic.ts";
import {
  type ChatRequest,
  correctiveRemoval,
  EFFORT_REFUSAL,
  type Removed,
  toChatBody,
} from "./chatRequest.ts";
import { type ChatDelta, chunkError, makeChatCollector } from "./chatStream.ts";
import { askedEffort, directAnthropicBody, directResponsesBody, withoutEffort } from "./direct.ts";
import {
  type BridgeFailure,
  cutOff,
  isFinalFailure,
  providerCode,
  providerFailure,
  providerMessage,
  redact,
  retryAfterSeconds,
  tooSlow,
  unreachable,
} from "./errors.ts";
import { isRecord, parseJson, text, type Json } from "./json.ts";
import { makeResponsesWriter, responsesToChat } from "./responses.ts";
import { makeSseParser } from "./sse.ts";

export interface ApiBridgeOptions {
  readonly keepAliveMs: number;
  readonly firstByteMs: number;
  readonly idleMs: number;
  readonly maxBodyBytes: number;
  readonly maxRequests: number;
}

export const DEFAULT_OPTIONS: ApiBridgeOptions = {
  keepAliveMs: 10_000,
  firstByteMs: 10 * 60_000,
  idleMs: 5 * 60_000,
  maxBodyBytes: 64 * 1024 * 1024,
  maxRequests: 64,
};

const MAX_CORRECTIONS = 3;
/** Provider error bodies, whole replies and one streamed event are read into memory up to this. */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;

interface Route {
  readonly route: ApiBridge.ApiBridgeRoute;
  readonly open: Set<AbortController>;
}

/** One request from Claude Code or Codex. */
interface Exchange {
  readonly route: ApiBridge.ApiBridgeRoute;
  readonly request: NodeHttp.IncomingMessage;
  readonly response: NodeHttp.ServerResponse;
  readonly abort: AbortController;
  readonly format: "anthropic" | "responses";
  readonly options: ApiBridgeOptions;
  /** Models that refused an effort level, for as long as the server runs. */
  readonly noEffort: Set<string>;
  status: number;
}

const digest = (token: string) => NodeCrypto.createHash("sha256").update(token).digest("hex");

const providerName = (exchange: Exchange) => exchange.route.accountName;

const secrets = (exchange: Exchange) => [Redacted.value(exchange.route.apiKey)];

/** For replies that carry no account details of their own. */
const responsesShell = { model: "", provider: "", name: "", quirks: [], tools: new Map() };

const sendJson = (
  response: NodeHttp.ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  if (response.headersSent || response.destroyed) return;
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(body));
};

const sendFailure = (exchange: Exchange, failure: BridgeFailure) => {
  exchange.status = failure.status;
  const headers: Record<string, string> =
    failure.retryAfter === undefined ? {} : { "retry-after": String(failure.retryAfter) };
  if (exchange.format === "anthropic") {
    sendJson(exchange.response, failure.status, anthropicErrorBody(failure), headers);
  } else if (isFinalFailure(failure) && !exchange.request.url?.startsWith("/v1/responses/")) {
    // Codex compacts a full chat, and shows an error without retrying it, only when the stream
    // itself says so. It retries every error status but 400.
    const writer = makeResponsesWriter(responsesShell);
    startStream(exchange.response);
    exchange.response.end(writer.start() + writer.fail(failure));
  } else {
    sendJson(
      exchange.response,
      failure.status,
      { error: { message: failure.message, type: "provider_error", code: failure.status } },
      headers,
    );
  }
};

const startStream = (response: NodeHttp.ServerResponse) => {
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  response.flushHeaders();
};

/** Waits while the program reads slower than the provider writes. */
const write = (response: NodeHttp.ServerResponse, data: string | Buffer): Promise<void> => {
  if (response.destroyed || data.length === 0 || response.write(data)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      response.off("drain", done).off("close", done);
      resolve();
    };
    response.on("drain", done).on("close", done);
  });
};

const readBody = (request: NodeHttp.IncomingMessage, limit: number) =>
  new Promise<string | undefined>((resolve, reject) => {
    const chunks: Array<Buffer> = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      // Keep reading past the limit, so the program still gets the answer.
      if (size <= limit) chunks.push(chunk);
    });
    request.on("end", () =>
      resolve(size <= limit ? Buffer.concat(chunks).toString("utf8") : undefined),
    );
    request.on("error", reject);
  });

const TIMED_OUT = "timedOut";

/** POSTs to the provider. A redirect is never followed, so the key stays at the saved address. */
const callProvider = (
  exchange: Exchange,
  url: string,
  headers: Record<string, string>,
  body: string,
) =>
  new Promise<NodeHttp.IncomingMessage>((resolve, reject) => {
    const { apiKey, endpoint } = exchange.route;
    const key = Redacted.value(apiKey);
    const target = new URL(url);
    const signal = exchange.abort.signal;
    const upstream = (target.protocol === "https:" ? NodeHttps : NodeHttp).request(target, {
      method: "POST",
      signal,
      headers: {
        ...headers,
        ...(key === ""
          ? {}
          : endpoint.provider.auth === "x-api-key"
            ? { "x-api-key": key }
            : { authorization: `Bearer ${key}` }),
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body)),
      },
    });
    const timer = setTimeout(
      () => upstream.destroy(new Error(TIMED_OUT)),
      exchange.options.firstByteMs,
    );
    upstream.on("response", (reply) => {
      clearTimeout(timer);
      // Silence, not total time: a long answer that keeps arriving is fine.
      const { socket } = reply;
      const silent = () => reply.destroy(new Error(TIMED_OUT));
      socket.setTimeout(exchange.options.idleMs, silent);
      // The connection is reused for later requests, so take the timer off again.
      reply.once("close", () => socket.setTimeout(0).off("timeout", silent));
      resolve(reply);
    });
    upstream.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    upstream.end(body);
  });

const transportFailure = (exchange: Exchange, error: unknown) =>
  error instanceof Error && error.message === TIMED_OUT
    ? tooSlow(providerName(exchange))
    : unreachable(providerName(exchange));

const streamFailure = (exchange: Exchange, error: unknown) =>
  error instanceof Error && error.message === TIMED_OUT
    ? tooSlow(providerName(exchange))
    : cutOff(providerName(exchange));

const readReply = async (reply: NodeHttp.IncomingMessage): Promise<string> => {
  const chunks: Array<Buffer> = [];
  let size = 0;
  for await (const chunk of reply as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_REPLY_BYTES) break;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

const statusFailure = async (exchange: Exchange, reply: NodeHttp.IncomingMessage) => {
  const body = await readReply(reply).catch(() => "");
  const detail = providerMessage(body);
  return {
    failure: providerFailure({
      provider: providerName(exchange),
      status: reply.statusCode ?? 502,
      detail,
      code: providerCode(parseJson(body)),
      secrets: secrets(exchange),
      retryAfter: retryAfterSeconds(reply.headers["retry-after"], Date.now()),
    }),
    detail,
  };
};

/** A failure the provider put inside a 200 reply or a stream. */
const inlineFailure = (exchange: Exchange, chunk: Json, detail: string) => {
  const code = isRecord(chunk.error) ? Number(chunk.error.code ?? chunk.error.status) : NaN;
  return providerFailure({
    provider: providerName(exchange),
    status: code >= 400 && code < 600 ? code : 200,
    detail,
    code: providerCode(chunk),
    secrets: secrets(exchange),
  });
};

const isStream = (reply: NodeHttp.IncomingMessage) =>
  (reply.headers["content-type"] ?? "").includes("text/event-stream");

const succeeded = (reply: NodeHttp.IncomingMessage) =>
  (reply.statusCode ?? 0) >= 200 && (reply.statusCode ?? 0) < 300;

const effortKey = ({ route }: Exchange, model: string) =>
  JSON.stringify([route.instanceId, route.endpoint.baseUrl, model]);

/** The picked level as this provider knows it. Codex says "default" for none. */
const offeredEffort = (providerId: string, asked: unknown): string | undefined => {
  const levels = apiEffortLevels(providerId);
  if (typeof asked !== "string") return undefined;
  if (levels.includes(asked)) return asked;
  if (asked === "minimal") return levels[0];
  return asked === "xhigh" || asked === "max" ? levels.at(-1) : undefined;
};

/** Claude Code or Codex to a provider that only has Chat Completions. */
const translate = async (exchange: Exchange, body: Json, model: string) => {
  const { route, format } = exchange;
  const { endpoint } = route;
  const { id: provider, name, quirks } = endpoint.provider;
  const images = route.models.find((entry) => entry.slug === model)?.images;

  const names = format === "anthropic" ? anthropicToolNames(body) : undefined;
  let request: ChatRequest;
  let makeWriter: () => ReturnType<typeof makeAnthropicWriter>;
  if (format === "anthropic") {
    request = anthropicToChat(body, provider);
    makeWriter = () => makeAnthropicWriter({ model, provider, quirks, names });
  } else {
    const converted = responsesToChat(body, provider);
    request = converted.request;
    makeWriter = () =>
      makeResponsesWriter({ model, provider, name, quirks, tools: converted.tools });
  }

  const refused = effortKey(exchange, model);
  const effort = offeredEffort(provider, askedEffort(body));
  if (effort && !exchange.noEffort.has(refused)) request = { ...request, effort };

  const removed = new Set<Removed>();
  let reply: NodeHttp.IncomingMessage;
  for (;;) {
    const chat = toChatBody(request, { model, quirks, images, removed });
    try {
      reply = await callProvider(
        exchange,
        `${endpoint.baseUrl}/chat/completions`,
        { accept: "text/event-stream" },
        JSON.stringify(chat),
      );
    } catch (error) {
      return sendFailure(exchange, transportFailure(exchange, error));
    }
    if (succeeded(reply)) break;
    const status = reply.statusCode ?? 502;
    const { failure, detail } = await statusFailure(exchange, reply);
    const removal =
      removed.size < MAX_CORRECTIONS ? correctiveRemoval(status, chat, detail) : undefined;
    if (!removal) return sendFailure(exchange, failure);
    removed.add(removal);
  }
  if (removed.has("effort")) exchange.noEffort.add(refused);

  const collector = makeChatCollector(
    request.messages.flatMap((message) =>
      message.role === "assistant" ? message.calls.map((call) => call.id) : [],
    ),
  );
  const whole = !isStream(reply);
  let wholeChunk: Json | undefined;
  if (whole) {
    const parsed = parseJson(await readReply(reply).catch(() => ""));
    if (!isRecord(parsed)) return sendFailure(exchange, cutOff(providerName(exchange)));
    const error = chunkError(parsed);
    if (error !== undefined) {
      return sendFailure(exchange, inlineFailure(exchange, parsed, error));
    }
    wholeChunk = parsed;
  }

  const wantsStream = format === "responses" || body.stream === true;
  const writer = makeWriter();
  const answer = makeAnswerFilter(Redacted.value(route.apiKey), request.stop ?? []);
  const deltas: Array<ChatDelta> = [];
  let lastWrite = Date.now();
  let keepAlive: NodeJS.Timeout | undefined;
  const send = async (data: string) => {
    if (!wantsStream || data === "") return;
    lastWrite = Date.now();
    await write(exchange.response, data);
  };
  const show = async (pieces: ReadonlyArray<ChatDelta>) => {
    for (const delta of pieces) {
      deltas.push(delta);
      await send(writer.delta(delta));
    }
  };
  const feed = (chunk: Json) => show(collector.feed(chunk).flatMap(answer.push));

  let failure: BridgeFailure | undefined;
  try {
    if (wantsStream) {
      startStream(exchange.response);
      await send(writer.start());
      const every = exchange.options.keepAliveMs;
      // Covers slow models and long tool arguments, which are held until they are whole.
      keepAlive = setInterval(
        () => {
          if (Date.now() - lastWrite >= every) void send(writer.ping());
        },
        Math.max(1, every / 2),
      );
    }
    if (wholeChunk) {
      await feed(wholeChunk);
    } else {
      const parser = makeSseParser(MAX_REPLY_BYTES);
      const decoder = new TextDecoder();
      let finished = false;
      const handle = async (data: string) => {
        if (data === "[DONE]") finished = true;
        const chunk = finished || failure ? undefined : parseJson(data);
        if (!isRecord(chunk)) return;
        const error = chunkError(chunk);
        if (error !== undefined) failure = inlineFailure(exchange, chunk, error);
        else await feed(chunk);
      };
      for await (const bytes of reply as AsyncIterable<Buffer>) {
        for (const event of parser.push(decoder.decode(bytes, { stream: true }))) {
          await handle(event.data);
        }
        if (finished || failure) break;
      }
      for (const event of parser.end()) await handle(event.data);
    }
  } catch (error) {
    // An answer that already said it was finished is whole, however the connection ended.
    if (!collector.end()) failure ??= streamFailure(exchange, error);
  } finally {
    clearInterval(keepAlive);
    reply.destroy();
  }
  if (exchange.abort.signal.aborted) return;

  const ended = failure ? undefined : collector.end();
  const result = ended && answer.finish(ended);
  if (!result) failure ??= cutOff(providerName(exchange));
  await show(answer.end());
  if (failure) exchange.status = failure.status;
  if (wantsStream) {
    await send(result ? writer.finish(result) : writer.fail(failure!));
    exchange.response.end();
  } else if (result) {
    sendJson(
      exchange.response,
      200,
      anthropicMessage({ model, provider, quirks, names }, deltas, result),
    );
  } else {
    sendFailure(exchange, failure!);
  }
};

const TERMINAL_EVENT = {
  anthropic: /"type":\s*"(message_stop|error)"/,
  responses: /"type":\s*"(response\.(completed|incomplete|failed)|error)"/,
} as const;

/** The provider speaks the program's own format: swap the key and relay the reply. */
const passThrough = async (
  exchange: Exchange,
  path: string,
  headers: Record<string, string>,
  body: Json,
) => {
  const { response, format } = exchange;
  const key = Redacted.value(exchange.route.apiKey);
  const refused = effortKey(exchange, String(body.model));
  let sent = exchange.noEffort.has(refused) ? withoutEffort(body) : body;
  let retried = false;
  let reply: NodeHttp.IncomingMessage;
  for (;;) {
    try {
      reply = await callProvider(
        exchange,
        `${exchange.route.endpoint.baseUrl}${path}`,
        headers,
        JSON.stringify(sent),
      );
    } catch (error) {
      return sendFailure(exchange, transportFailure(exchange, error));
    }
    if (succeeded(reply)) break;
    const status = reply.statusCode ?? 502;
    const { failure, detail } = await statusFailure(exchange, reply);
    const refusesEffort =
      !retried &&
      (status === 400 || status === 422) &&
      askedEffort(sent) !== undefined &&
      EFFORT_REFUSAL.test(detail);
    if (!refusesEffort) return sendFailure(exchange, failure);
    retried = true;
    sent = withoutEffort(sent);
  }
  if (retried) exchange.noEffort.add(refused);

  if (!isStream(reply)) {
    const whole = await readReply(reply).catch(() => "");
    const parsed = parseJson(whole);
    if (!isRecord(parsed)) return sendFailure(exchange, cutOff(providerName(exchange)));
    if (parsed.type === "error" || chunkError(parsed) !== undefined) {
      return sendFailure(exchange, inlineFailure(exchange, parsed, providerMessage(whole)));
    }
    return sendJson(response, 200, redactJson(parsed, answerSecrets(key)));
  }

  startStream(response);
  // The last bytes seen, to tell a finished reply from a cut one.
  let tail = "";
  let finished = false;
  let failure: BridgeFailure | undefined;
  const filter = keyByteFilter(key);
  try {
    for await (const bytes of reply as AsyncIterable<Buffer>) {
      tail = (tail + bytes.toString("latin1")).slice(-64 * 1024);
      finished ||= TERMINAL_EVENT[format].test(tail);
      await write(response, filter.push(bytes));
    }
    await write(response, filter.end());
  } catch (error) {
    failure = streamFailure(exchange, error);
  }
  if (exchange.abort.signal.aborted) return;
  if (!finished) {
    failure ??= cutOff(providerName(exchange));
    exchange.status = failure.status;
    const writer =
      format === "anthropic"
        ? makeAnthropicWriter({ model: "", provider: "", quirks: [] })
        : makeResponsesWriter(responsesShell);
    // A blank line first, in case the cut left half an event behind.
    await write(response, `\n\n${writer.fail(failure)}`);
  }
  response.end();
};

const PATHS = {
  anthropic: ["/v1/messages", "/v1/messages/count_tokens"],
  // Codex compacts OpenAI chats on its own path.
  responses: ["/v1/responses", "/v1/responses/compact"],
} as const;

const handle = async (exchange: Exchange, url: URL) => {
  const { route, request, response, format, options } = exchange;
  const { endpoint } = route;
  const direct = endpoint.wire !== "chat";
  const path = url.pathname;
  const known = (PATHS[format] as ReadonlyArray<string>).indexOf(path);
  if (request.method !== "POST" || known < 0 || (known > 0 && !direct)) {
    exchange.status = 404;
    return sendJson(response, 404, { error: { message: "Not found." } });
  }
  const raw = await readBody(request, options.maxBodyBytes);
  if (raw === undefined) {
    return sendFailure(exchange, {
      status: 413,
      message: "The request is too large.",
      contextTooLong: false,
    });
  }
  const parsed = parseJson(raw);
  if (!isRecord(parsed)) {
    return sendFailure(exchange, {
      status: 400,
      message: "The request is not valid JSON.",
      contextTooLong: false,
    });
  }
  // Background calls name claude-* or gpt-* models the provider may not have.
  const asked = text(parsed.model);
  const model = route.models.some((entry) => entry.slug === asked)
    ? asked
    : (route.models[0]?.slug ?? asked);
  const body: Json = { ...parsed, model };
  // Pi can't leave its output limit out, and this one would cut long answers and file writes.
  if (endpoint.pi && body.max_output_tokens === PI_UNSET_OUTPUT_TOKENS) {
    delete body.max_output_tokens;
  }
  if (!direct) return translate(exchange, body, model);

  const header = (name: string): Record<string, string> => {
    const value = request.headers[name];
    return typeof value === "string" ? { [name]: value } : {};
  };
  if (format === "responses") {
    return passThrough(
      exchange,
      path.slice("/v1".length),
      { ...header("accept"), ...header("openai-beta") },
      directResponsesBody(body),
    );
  }
  const full = endpoint.provider.anthropicDialect === "full";
  return passThrough(
    exchange,
    full ? `${path}${url.search}` : path,
    {
      ...header("accept"),
      "anthropic-version": "2023-06-01",
      ...header("anthropic-version"),
      ...(full ? header("anthropic-beta") : {}),
    },
    directAnthropicBody(body, { provider: endpoint.provider.id, full, pi: endpoint.pi }),
  );
};

export const make = Effect.fn("ApiBridge.make")(function* (
  options: ApiBridgeOptions = DEFAULT_OPTIONS,
) {
  const services = yield* Effect.context<never>();
  const log = Effect.runForkWith(services);
  /** Keyed by the sha256 of the token; the token itself is not kept. */
  const routes = new Map<string, Route>();
  const noEffort = new Set<string>();
  let active = 0;
  let port = 0;
  let server: NodeHttp.Server | undefined;
  let listening: Promise<number> | undefined;

  const onRequest = (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) => {
    response.on("error", () => {});
    const refuse = (status: number, message: string, headers: Record<string, string> = {}) => {
      request.resume();
      sendJson(response, status, { type: "error", error: { message } }, headers);
    };
    // A web page can reach loopback, so only a direct local client is served.
    if (request.headers.origin !== undefined || request.headers.host !== `127.0.0.1:${port}`) {
      return refuse(403, "Refused.");
    }
    const bearer = /^Bearer (.+)$/i.exec(request.headers.authorization ?? "")?.[1];
    const apiKeyHeader = request.headers["x-api-key"];
    const token = bearer ?? (typeof apiKeyHeader === "string" ? apiKeyHeader : "");
    const entry = token ? routes.get(digest(token)) : undefined;
    if (!entry) return refuse(401, "Unknown token.");
    if (active >= options.maxRequests) {
      return refuse(429, "Too many requests at once.", { "retry-after": "1" });
    }

    // Outside `handle`, a path that is no URL would throw and stop the whole server.
    const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
    if (!url) return refuse(404, "Not found.");

    const abort = new AbortController();
    const exchange: Exchange = {
      route: entry.route,
      request,
      response,
      abort,
      format: entry.route.endpoint.harness === "codex" ? "responses" : "anthropic",
      options,
      noEffort,
      status: 200,
    };
    active += 1;
    entry.open.add(abort);
    const started = Date.now();
    // Removing the account cuts its requests off; a program that left stops the upstream call.
    abort.signal.addEventListener("abort", () => response.destroy(), { once: true });
    response.once("close", () => {
      active -= 1;
      entry.open.delete(abort);
      if (!response.writableFinished) abort.abort();
      // Route, status and time only: never bodies, headers or keys.
      log(
        Effect.logDebug("API bridge request", {
          provider: entry.route.endpoint.provider.id,
          status: exchange.status,
          milliseconds: Date.now() - started,
        }),
      );
    });

    handle(exchange, url).catch((error: unknown) => {
      log(
        Effect.logWarning("API bridge request failed", {
          provider: entry.route.endpoint.provider.id,
          error: redact(String(error), [...secrets(exchange), token]),
        }),
      );
      if (response.headersSent) response.destroy();
      else sendFailure(exchange, unreachable(providerName(exchange)));
    });
  };

  /** Starts on the first account, and again after a failed start. */
  const listen = () =>
    (listening ??= new Promise<number>((resolve, reject) => {
      const next = NodeHttp.createServer(onRequest);
      next.once("error", (error) => {
        listening = undefined;
        reject(error);
      });
      next.listen(0, "127.0.0.1", () => {
        const address = next.address();
        port = typeof address === "object" && address ? address.port : 0;
        server = next;
        resolve(port);
      });
    }));

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const entry of routes.values()) for (const abort of entry.open) abort.abort();
      routes.clear();
      server?.close();
      server?.closeAllConnections();
    }),
  );

  const register = Effect.fn("ApiBridge.register")(function* (route: ApiBridge.ApiBridgeRoute) {
    const bound = yield* Effect.tryPromise({
      try: listen,
      catch: (cause) =>
        new ApiBridge.ApiBridgeError({ detail: "Couldn't start the local API bridge.", cause }),
    });
    const token = `mrb_${NodeCrypto.randomBytes(32).toString("base64url")}`;
    const key = digest(token);
    yield* Effect.acquireRelease(
      Effect.sync(() => routes.set(key, { route, open: new Set() })),
      () =>
        Effect.sync(() => {
          for (const abort of routes.get(key)?.open ?? []) abort.abort();
          routes.delete(key);
        }),
    );
    return { origin: `http://127.0.0.1:${bound}`, token: Redacted.make(token) };
  });

  return ApiBridge.ApiBridge.of({ register });
});

export const layer: Layer.Layer<ApiBridge.ApiBridge> = Layer.effect(ApiBridge.ApiBridge, make());
