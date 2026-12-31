// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/global-fetch-in-effect, effecttsgo/promise-all-in-effect, effecttsgo/global-timers -- the test drives the listener as a plain HTTP client.
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";

import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { type ApiHarness, resolveApiProviderEndpoint } from "@meshrouter/shared/apiProviders";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Scope from "effect/Scope";

import type * as ApiBridge from "../ApiBridge.ts";
import { type ApiBridgeOptions, DEFAULT_OPTIONS, make } from "./ApiBridgeLive.ts";
import {
  chunk,
  FAKE_KEY,
  type FakeHandler,
  openStream,
  PARALLEL_CALLS,
  replyChat,
  replyEvents,
  replyJson,
  startFakeProvider,
  textReply,
  toolCallChunks,
  usageChunk,
} from "./testing/fakeProvider.ts";

type Kind =
  | "claude-translate"
  | "codex-translate"
  | "claude-direct"
  | "codex-direct"
  | "pi-translate"
  | "pi-direct";

const KINDS: Record<Kind, { id: string; harness: ApiHarness; path: string }> = {
  "claude-translate": { id: "custom-openai", harness: "claudeAgent", path: "/v1/messages" },
  "codex-translate": { id: "custom-openai", harness: "codex", path: "/v1/responses" },
  "claude-direct": { id: "custom-anthropic", harness: "claudeAgent", path: "/v1/messages" },
  "pi-translate": { id: "custom-openai", harness: "pi", path: "/v1/responses" },
  "pi-direct": { id: "openai", harness: "pi", path: "/v1/responses" },
  "codex-direct": { id: "openai", harness: "codex", path: "/v1/responses" },
};

const routeFor = (
  kind: Kind,
  url: string,
  key = FAKE_KEY,
  accountName?: string,
): ApiBridge.ApiBridgeRoute => {
  const { id, harness } = KINDS[kind];
  const resolved = resolveApiProviderEndpoint({ id, baseUrl: url }, harness);
  if (!resolved.ok) throw new Error(resolved.problem);
  return {
    instanceId: ProviderInstanceId.make(`api-${kind}`),
    accountName: accountName ?? resolved.endpoint.provider.name,
    // OpenAI's address is fixed, so the test points it at the fake.
    endpoint: id === "openai" ? { ...resolved.endpoint, baseUrl: url } : resolved.endpoint,
    apiKey: Redacted.make(key),
    models: [{ slug: "first-model" }, { slug: "second-model" }],
  };
};

const setup = Effect.fn(function* (
  kind: Kind,
  handler: FakeHandler,
  options: Partial<ApiBridgeOptions> = {},
  accountName?: string,
) {
  const fake = yield* Effect.acquireRelease(
    Effect.promise(() => startFakeProvider(handler)),
    (server) => Effect.promise(server.close),
  );
  const bridge = yield* make({ ...DEFAULT_OPTIONS, ...options });
  const address = yield* bridge.register(routeFor(kind, fake.url, FAKE_KEY, accountName));
  const token = Redacted.value(address.token);
  const url = `${address.origin}${KINDS[kind].path}`;
  const post = (body: unknown, headers: Record<string, string> = {}, init: RequestInit = {}) =>
    fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...headers },
      body: JSON.stringify(body),
      ...init,
    });
  const send = (body: unknown) =>
    Effect.promise(async () => {
      const reply = await post(body);
      return { status: reply.status, headers: reply.headers, text: await reply.text() };
    });
  return { fake, bridge, address, token, url, post, send };
});

const events = (text: string): Array<Record<string, any>> =>
  text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));

const types = (text: string) => events(text).map((event) => event.type as string);

const claudeAsk = {
  model: "claude-haiku",
  max_tokens: 100,
  stream: true,
  messages: [{ role: "user", content: "go" }],
  tools: [{ name: "Bash", input_schema: { type: "object" } }],
};
const codexAsk = {
  model: "gpt-hidden",
  stream: true,
  input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "go" }] }],
  tools: [
    {
      type: "namespace",
      name: "mcp__docs",
      tools: [{ type: "function", name: "find", parameters: { type: "object" } }],
    },
    { type: "custom", name: "apply_patch" },
  ],
};

const bothTranslators = [
  { kind: "claude-translate" as const, ask: claudeAsk },
  { kind: "codex-translate" as const, ask: codexAsk },
];

/** A reply that never looks finished: neither program's normal ending. */
const assertBroken = (kind: Kind, text: string) => {
  const seen = types(text);
  if (kind.startsWith("claude")) {
    assert.include(seen, "error");
    assert.notInclude(seen, "message_stop");
  } else {
    assert.include(seen, "response.failed");
    assert.notInclude(seen, "response.completed");
  }
};

describe("ApiBridge recorded streams", () => {
  it.live("plain text, with the real key upstream and the account's first model", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("claude-translate", (_, response) =>
        replyChat(response, textReply("Hel", "lo")),
      );
      const reply = yield* send(claudeAsk);
      assert.deepEqual(types(reply.text), [
        "message_start",
        "content_block_start",
        "content_block_delta",
        "content_block_delta",
        "content_block_stop",
        "message_delta",
        "message_stop",
      ]);
      const end = events(reply.text).at(-2)!;
      assert.equal(end.delta.stop_reason, "end_turn");
      assert.deepInclude(end.usage, {
        input_tokens: 200,
        cache_read_input_tokens: 100,
        output_tokens: 40,
      });
      const upstream = fake.requests[0]!;
      assert.equal(upstream.path, "/chat/completions");
      assert.equal(upstream.headers.authorization, `Bearer ${FAKE_KEY}`);
      assert.equal(upstream.body.model, "first-model");
      assert.notInclude(JSON.stringify([upstream.headers, upstream.body]), "mrb_");
    }),
  );

  it.live("leaves out the output limit Pi sends when nobody set one, and keeps a real one", () =>
    Effect.gen(function* () {
      for (const [kind, field] of [
        ["pi-translate", "max_tokens"],
        ["pi-direct", "max_output_tokens"],
        ["codex-translate", "max_tokens"],
      ] as const) {
        const { send, fake } = yield* setup(kind, (_, response) =>
          kind === "pi-direct"
            ? replyJson(response, { id: "r", output: [] })
            : replyChat(response, textReply("ok")),
        );
        for (const max_output_tokens of [16_384, 13_107]) {
          yield* send({ ...codexAsk, max_output_tokens });
        }
        assert.deepEqual(
          fake.requests.map((request) => request.body[field]),
          [kind === "codex-translate" ? 16_384 : undefined, 13_107],
          kind,
        );
      }
    }),
  );

  it.live("one tool, then its result goes back", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("claude-translate", (_, response, index) =>
        replyChat(
          response,
          index === 0
            ? [
                ...toolCallChunks(0, "call_1", "Bash", { command: "echo hi" }),
                chunk({}, "tool_calls"),
              ]
            : textReply("done"),
        ),
      );
      const first = events((yield* send(claudeAsk)).text);
      const block = first.find((event) => event.content_block?.type === "tool_use")!;
      assert.deepInclude(block.content_block, { id: "call_1", name: "Bash" });
      const delta = first.find((event) => event.delta?.type === "input_json_delta")!;
      assert.deepEqual(JSON.parse(delta.delta.partial_json), { command: "echo hi" });
      assert.equal(first.at(-2)!.delta.stop_reason, "tool_use");
      yield* send({
        ...claudeAsk,
        messages: [
          ...claudeAsk.messages,
          { role: "assistant", content: [{ type: "tool_use", id: "call_1", name: "Bash" }] },
          {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "call_1", content: "hi" }],
          },
        ],
      });
      const messages = fake.requests[1]!.body.messages as Array<Record<string, unknown>>;
      assert.deepEqual(messages.at(-1), { role: "tool", tool_call_id: "call_1", content: "hi" });
    }),
  );

  it.live("several tools at once give ordered blocks", () =>
    Effect.gen(function* () {
      const { send } = yield* setup("claude-translate", (_, response) =>
        replyChat(response, PARALLEL_CALLS),
      );
      const seen = events((yield* send(claudeAsk)).text);
      assert.deepEqual(
        seen
          .filter((event) => event.type === "content_block_start")
          .map((event) => [event.index, event.content_block.name ?? event.content_block.type]),
        [
          [0, "text"],
          [1, "Read"],
          [2, "Bash"],
        ],
      );
    }),
  );

  it.live("Codex gets namespace and freeform calls back as it declared them", () =>
    Effect.gen(function* () {
      const { send } = yield* setup("codex-translate", (_, response) =>
        replyChat(response, [
          chunk({ reasoning_content: "Hm." }),
          chunk({ content: "Looking." }),
          ...toolCallChunks(0, "c1", "mcp__docs__find", { q: "x" }),
          ...toolCallChunks(1, "c2", "apply_patch", { input: "*** Patch" }),
          chunk({}, "tool_calls"),
          usageChunk(300, 40, 100),
        ]),
      );
      const seen = events((yield* send(codexAsk)).text);
      const items = seen
        .filter((event) => event.type === "response.output_item.done")
        .map((event) => event.item);
      assert.deepEqual(
        items.map((item) => item.type),
        ["reasoning", "message", "function_call", "custom_tool_call"],
      );
      assert.deepEqual(items[0].summary, [{ type: "summary_text", text: "Hm." }]);
      assert.deepInclude(items[2], {
        call_id: "c1",
        name: "find",
        namespace: "mcp__docs",
        arguments: '{"q":"x"}',
      });
      assert.deepInclude(items[3], { call_id: "c2", name: "apply_patch", input: "*** Patch" });
      const completed = seen.at(-1)!;
      assert.equal(completed.type, "response.completed");
      assert.deepInclude(completed.response.usage, {
        input_tokens: 300,
        output_tokens: 40,
        total_tokens: 340,
      });
    }),
  );

  it.live("a length stop ends Codex as incomplete and Claude as max_tokens", () =>
    Effect.gen(function* () {
      const cut = [chunk({ content: "a" }), chunk({}, "length")];
      const codex = yield* setup("codex-translate", (_, response) => replyChat(response, cut));
      assert.equal(types((yield* codex.send(codexAsk)).text).at(-1), "response.incomplete");
      const claude = yield* setup("claude-translate", (_, response) => replyChat(response, cut));
      const seen = events((yield* claude.send(claudeAsk)).text);
      assert.equal(seen.at(-2)!.delta.stop_reason, "max_tokens");
    }),
  );

  it.live("a tool call cut off by the output limit is not run", () =>
    Effect.gen(function* () {
      const cut = [
        chunk({
          tool_calls: [
            {
              index: 0,
              id: "c1",
              function: { name: "clear_rows", arguments: '{"table":"orders","filter":"id = 1' },
            },
          ],
        }),
        chunk({}, "length"),
      ];
      const claude = yield* setup("claude-translate", (_, response) => replyChat(response, cut));
      const reply = yield* claude.send(claudeAsk);
      assert.notInclude(reply.text, "tool_use");
      assert.equal(events(reply.text).at(-2)!.delta.stop_reason, "max_tokens");
      const codex = yield* setup("codex-translate", (_, response) => replyChat(response, cut));
      const last = yield* codex.send(codexAsk);
      assert.notInclude(last.text, "function_call");
      assert.deepInclude(events(last.text).at(-1)!.response, {
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
      });
    }),
  );

  it.live("a filtered answer ends Codex in a way it does not retry", () =>
    Effect.gen(function* () {
      const { send } = yield* setup("codex-translate", (_, response) =>
        replyChat(response, [chunk({ content: "Sorry" }), chunk({}, "content_filter")]),
      );
      const { type, response } = events((yield* send(codexAsk)).text).at(-1)!;
      assert.equal(type, "response.failed");
      assert.deepEqual(response.error, {
        code: "invalid_prompt",
        message: "OpenAI-compatible stopped this answer because of its content filter.",
      });
    }),
  );

  it.live("a finished answer counts, even when the provider then drops the connection", () =>
    Effect.gen(function* () {
      for (const { kind, ask } of bothTranslators) {
        const { send } = yield* setup(kind, (_, response) => {
          openStream(response);
          response.write(`data: ${JSON.stringify(chunk({ content: "all" }, "stop"))}\n\n`);
          setTimeout(() => response.destroy(), 20);
        });
        assert.include(
          ["message_stop", "response.completed"],
          types((yield* send(ask)).text).at(-1)!,
        );
      }
    }),
  );

  it.live("images in a prompt and in a tool result reach the provider", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("claude-translate", (_, response) =>
        replyChat(response, textReply("seen")),
      );
      const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "A" } };
      yield* send({ ...claudeAsk, messages: [{ role: "user", content: [png] }] });
      assert.include(JSON.stringify(fake.requests[0]!.body), "data:image/png;base64,A");
    }),
  );

  it.live("plain JSON answered to a stream request is replayed as events", () =>
    Effect.gen(function* () {
      const { send } = yield* setup("claude-translate", (_, response) =>
        replyJson(response, {
          choices: [
            {
              message: {
                content: "hi",
                tool_calls: [{ id: "c", function: { name: "Bash", arguments: "{}" } }],
              },
              finish_reason: "tool_calls",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 2 },
        }),
      );
      assert.equal(types((yield* send(claudeAsk)).text).at(-1), "message_stop");
      const whole = JSON.parse((yield* send({ ...claudeAsk, stream: false })).text);
      assert.equal(whole.stop_reason, "tool_use");
      assert.deepEqual(
        whole.content.map((block: any) => block.type),
        ["text", "tool_use"],
      );
    }),
  );

  it.live("a cut-off stream never ends normally", () =>
    Effect.gen(function* () {
      for (const { kind, ask } of bothTranslators) {
        const { send } = yield* setup(kind, (_, response) => {
          openStream(response);
          response.write(`data: ${JSON.stringify(chunk({ content: "par" }))}\n\n`);
          setTimeout(() => response.destroy(), 20);
        });
        assertBroken(kind, (yield* send(ask)).text);
        const tidy = yield* setup(kind, (_, response) =>
          replyChat(response, [chunk({ content: "par" })]),
        );
        assertBroken(kind, (yield* tidy.send(ask)).text);
      }
    }),
  );

  it.live("an error in the middle of a stream is an error, with the key removed", () =>
    Effect.gen(function* () {
      for (const { kind, ask } of bothTranslators) {
        const { send } = yield* setup(kind, (_, response) =>
          replyChat(response, [
            chunk({ content: "par" }),
            { error: { message: `overloaded ${FAKE_KEY}`, code: 529 } },
          ]),
        );
        const { text } = yield* send(ask);
        assertBroken(kind, text);
        assert.include(text, "overloaded [key]");
        assert.notInclude(text, FAKE_KEY);
      }
    }),
  );

  it.live("a wrong key becomes our sentence, in a form the program does not retry", () =>
    Effect.gen(function* () {
      const replies = [
        [401, { error: { message: `bad key ${FAKE_KEY}` } }],
        [403, { message: "forbidden" }],
        [400, [{ error: { message: "API key not valid. Please pass a valid API key." } }]],
        [200, { success: false, msg: "Invalid API key" }],
      ] as const;
      for (const kind of Object.keys(KINDS) as Array<Kind>) {
        for (const [status, body] of replies) {
          // A direct OpenAI route sends errors as statuses only.
          if (status === 200 && kind === "codex-direct") continue;
          const { send } = yield* setup(kind, (_, response) => replyJson(response, body, status));
          const reply = yield* send(kind.startsWith("claude") ? claudeAsk : codexAsk);
          if (kind.startsWith("claude")) assert.equal(reply.status, 403, `${kind} ${status}`);
          else {
            const { type, response } = events(reply.text).at(-1)!;
            assert.equal(type, "response.failed", `${kind} ${status}`);
            assert.equal(response.error.code, "invalid_prompt");
          }
          assert.include(reply.text, "rejected the API key. Change it under Manage account.");
          assert.notInclude(reply.text, FAKE_KEY);
        }
      }
    }),
  );

  it.live("names the account, not the provider type, in an error", () =>
    Effect.gen(function* () {
      const { send } = yield* setup(
        "claude-translate",
        (_, response) => replyJson(response, { error: { message: "bad key" } }, 401),
        {},
        "Office",
      );
      const reply = yield* send(claudeAsk);
      assert.include(reply.text, "Office rejected the API key. Change it under Manage account.");
      assert.notInclude(reply.text, "OpenAI-compatible");
    }),
  );

  it.live("a rate limit keeps its status and retry-after, and is not retried", () =>
    Effect.gen(function* () {
      for (const kind of Object.keys(KINDS) as Array<Kind>) {
        const { send, fake } = yield* setup(kind, (_, response) =>
          replyJson(response, { error: { message: "slow down" } }, 429, { "retry-after": "7.2" }),
        );
        const reply = yield* send(kind.startsWith("claude") ? claudeAsk : codexAsk);
        assert.equal(reply.status, 429);
        assert.equal(reply.headers.get("retry-after"), "8");
        assert.equal(fake.requests.length, 1);
      }
    }),
  );

  it.live("no credit and too-long context say so in each program's words", () =>
    Effect.gen(function* () {
      const handler: FakeHandler = (request, response) =>
        (request.body.messages as Array<unknown>).length > 1
          ? replyJson(response, {}, 402)
          : replyJson(response, { error: { message: "maximum context length is 8" } }, 400);
      const claude = yield* setup("claude-translate", handler);
      const long = yield* claude.send(claudeAsk);
      assert.equal(long.status, 400);
      assert.include(long.text, "capability_rejected: prompt_too_long");
      const codex = yield* setup("codex-translate", handler);
      const failed = events((yield* codex.send(codexAsk)).text).at(-1)!;
      assert.equal(failed.response.error.code, "context_length_exceeded");
      const credit = yield* claude.send({
        ...claudeAsk,
        messages: [...claudeAsk.messages, { role: "assistant", content: "x" }],
      });
      assert.equal(credit.status, 403);
      assert.include(credit.text, "no credit left");
    }),
  );

  it.live("a provider that rejects two fields still succeeds", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("claude-translate", (request, response) => {
        for (const field of ["max_tokens", "stream_options"]) {
          if (field in request.body) {
            return replyJson(response, { error: { message: `bad field ${field}` } }, 400);
          }
        }
        replyChat(response, textReply("ok"));
      });
      assert.equal(types((yield* send(claudeAsk)).text).at(-1), "message_stop");
      assert.equal(fake.requests.length, 3);
    }),
  );

  it.live("ends the text at a stop string that the provider refuses to take", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("claude-translate", (request, response) =>
        "stop" in request.body
          ? replyJson(
              response,
              { error: { message: "Unsupported parameter: 'stop' is not supported." } },
              400,
            )
          : replyChat(response, [
              chunk({ content: "a < b <block>no</blo" }),
              chunk({ content: "ck> more" }),
              ...toolCallChunks(0, "c1", "Bash", {}),
              chunk({}, "tool_calls"),
            ]),
      );
      const ask = { ...claudeAsk, stream: false, stop_sequences: ["</block>"] };
      const whole = JSON.parse((yield* send(ask)).text);
      assert.deepEqual(whole.content, [{ type: "text", text: "a < b <block>no" }]);
      assert.equal(whole.stop_reason, "end_turn");
      assert.equal(fake.requests.length, 2);
      const seen = events((yield* send({ ...ask, stream: true })).text);
      assert.equal(seen.map((event) => event.delta?.text ?? "").join(""), "a < b <block>no");
    }),
  );

  it.live("sends no image again after OpenRouter's 404 for one", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("codex-translate", (request, response) =>
        JSON.stringify(request.body).includes("image_url")
          ? replyJson(
              response,
              { error: { message: "No endpoints found that support image input", code: 404 } },
              404,
            )
          : replyChat(response, textReply("ok")),
      );
      const image = { type: "input_image", image_url: "data:image/png;base64,A" };
      const reply = yield* send({
        ...codexAsk,
        input: [{ type: "message", role: "user", content: [image] }],
      });
      assert.equal(types(reply.text).at(-1), "response.completed");
      assert.equal(fake.requests.length, 2);
    }),
  );

  it.live("does not mistake an account named Vision for an image refusal", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup(
        "claude-translate",
        (request, response) =>
          JSON.stringify(request.body).includes("image_url")
            ? replyJson(response, { error: { message: "Request rejected" } }, 400)
            : replyChat(response, textReply("ok")),
        {},
        "Vision",
      );
      const image = {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: "A" },
      };
      const reply = yield* send({
        ...claudeAsk,
        messages: [{ role: "user", content: [image] }],
      });
      assert.equal(fake.requests.length, 1);
      assert.include(reply.text, "Vision answered 400: Request rejected");
    }),
  );

  it.live("keep-alives arrive while the provider is silent", () =>
    Effect.gen(function* () {
      for (const { kind, ask } of bothTranslators) {
        const { send } = yield* setup(
          kind,
          (_, response) => {
            openStream(response);
            setTimeout(() => {
              response.end(`data: ${JSON.stringify(chunk({ content: "a" }, "stop"))}\n\n`);
            }, 150);
          },
          { keepAliveMs: 30 },
        );
        assert.include(
          types((yield* send(ask)).text),
          kind === "claude-translate" ? "ping" : "response.in_progress",
        );
      }
    }),
  );

  it.live("cancel: a program that hangs up stops the provider call", () =>
    Effect.gen(function* () {
      for (const kind of Object.keys(KINDS) as Array<Kind>) {
        const { post, fake } = yield* setup(kind, (_, response) => {
          openStream(response);
          response.write(": open\n\n");
        });
        yield* Effect.promise(async () => {
          const abort = new AbortController();
          const reply = await post(
            kind.startsWith("claude") ? claudeAsk : codexAsk,
            {},
            {
              signal: abort.signal,
            },
          );
          await reply.body!.getReader().read();
          abort.abort();
          assert.isTrue(await fake.requests[0]!.aborted, kind);
        });
      }
    }),
  );

  it.live("silence past the limit is reported", () =>
    Effect.gen(function* () {
      const never = yield* setup("claude-translate", () => {}, { firstByteMs: 50 });
      const reply = yield* never.send(claudeAsk);
      assert.equal(reply.status, 502);
      assert.include(reply.text, "took too long");
      const stalls = yield* setup(
        "claude-translate",
        (_, response) => {
          openStream(response);
          response.write(`data: ${JSON.stringify(chunk({ content: "a" }))}\n\n`);
        },
        { idleMs: 50 },
      );
      assert.include((yield* stalls.send(claudeAsk)).text, "took too long");
    }),
  );
});

describe("ApiBridge direct routes", () => {
  const finished = [{ type: "message_start" }, { type: "message_stop" }];

  it.live("relays Messages byte for byte and swaps the auth", () =>
    Effect.gen(function* () {
      const { send, fake } = yield* setup("claude-direct", (_, response) =>
        replyEvents(response, finished),
      );
      const reply = yield* send({ ...claudeAsk, metadata: { user_id: "u" } });
      assert.equal(
        reply.text,
        finished.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
      );
      const upstream = fake.requests[0]!;
      assert.equal(upstream.path, "/v1/messages");
      assert.equal(upstream.headers.authorization, `Bearer ${FAKE_KEY}`);
      assert.equal(upstream.headers["anthropic-version"], "2023-06-01");
      assert.isUndefined(upstream.body.metadata);
      assert.equal(upstream.body.model, "first-model");
    }),
  );

  it.live("never forwards cookies, the token or program headers", () =>
    Effect.gen(function* () {
      const { post, fake, token } = yield* setup("codex-direct", (_, response) =>
        replyEvents(response, [{ type: "response.completed" }]),
      );
      yield* Effect.promise(async () => {
        const reply = await post(codexAsk, {
          cookie: "a=1",
          "x-codex-turn-metadata": "m",
          "x-stainless-os": "o",
          "x-api-key": token,
        });
        await reply.text();
      });
      const upstream = fake.requests[0]!;
      assert.equal(upstream.path, "/responses");
      for (const name of ["cookie", "x-codex-turn-metadata", "x-stainless-os", "x-api-key"]) {
        assert.isUndefined(upstream.headers[name], name);
      }
      assert.notInclude(JSON.stringify(upstream.headers), "mrb_");
    }),
  );

  it.live("a direct stream that stops early gets an error event", () =>
    Effect.gen(function* () {
      for (const kind of ["claude-direct", "codex-direct"] as const) {
        const { send } = yield* setup(kind, (_, response) => {
          openStream(response);
          response.write('event: message_start\ndata: {"type":"message_start"}\n\n');
          setTimeout(() => response.destroy(), 20);
        });
        assertBroken(kind, (yield* send(claudeAsk)).text);
      }
    }),
  );

  it.live("removes a key the provider repeats inside a 200 reply", () =>
    Effect.gen(function* () {
      const kinds = [
        ["claude-direct", claudeAsk, { type: "message_stop" }],
        ["codex-direct", codexAsk, { type: "response.completed" }],
      ] as const;
      for (const [kind, ask, last] of kinds) {
        const plain = yield* setup(kind, (_, response) =>
          replyJson(response, { type: "error", error: { message: `bad key ${FAKE_KEY}` } }),
        );
        const whole = yield* plain.send(ask);
        assert.include(whole.text, "bad key [key]");
        assert.notInclude(whole.text, FAKE_KEY);

        const event = `event: error\ndata: {"type":"error","error":{"message":"bad key ${FAKE_KEY}"}}\n\n`;
        const split = event.indexOf(FAKE_KEY) + 9;
        const streamed = yield* setup(kind, (_, response) => {
          openStream(response);
          response.write('data: {"text":"h\u00e9llo sk-test"}\n\n');
          response.write(event.slice(0, split));
          setTimeout(
            () => response.end(`${event.slice(split)}data: ${JSON.stringify(last)}\n\n`),
            20,
          );
        });
        const { text } = yield* streamed.send(ask);
        assert.include(text, "h\u00e9llo sk-test");
        assert.include(text, "bad key [key]");
        assert.notInclude(text, FAKE_KEY);
      }
    }),
  );

  it.live("removes a key the provider repeats inside an answer, on every route", () =>
    Effect.gen(function* () {
      const half = FAKE_KEY.length / 2;
      const direct = yield* setup("claude-direct", (_, response) =>
        replyJson(response, { type: "message", content: [{ type: "text", text: FAKE_KEY }] }),
      );
      const whole = yield* direct.send({ ...claudeAsk, stream: false });
      assert.deepEqual(JSON.parse(whole.text).content, [{ type: "text", text: "[key]" }]);

      const echo = [
        chunk({ reasoning_content: `Bearer ${FAKE_KEY.slice(0, half)}` }),
        chunk({ reasoning_content: FAKE_KEY.slice(half) }),
        chunk({ content: `h\u00e9llo sk-test ${FAKE_KEY.slice(0, half)}` }),
        chunk({ content: `${FAKE_KEY.slice(half)}. sk-te` }),
        ...toolCallChunks(0, "c1", "Bash", { command: `echo ${FAKE_KEY}` }),
        chunk({}, "tool_calls"),
      ];
      for (const { kind, ask } of [
        ...bothTranslators,
        { kind: "claude-translate" as const, ask: { ...claudeAsk, stream: false } },
      ]) {
        const { send } = yield* setup(kind, (_, response) => replyChat(response, echo));
        const { text } = yield* send(ask);
        assert.notInclude(text, FAKE_KEY);
        assert.include(text, "Bearer ");
        assert.include(text, "echo [key]");
        const shown = ask.stream
          ? events(text)
              .filter((event) => event.type !== "response.reasoning_summary_text.delta")
              .map((event) => event.delta?.text ?? (kind.startsWith("codex") ? event.delta : ""))
              .join("")
          : JSON.parse(text).content.find((block: any) => block.type === "text").text;
        assert.equal(shown, "h\u00e9llo sk-test [key]. sk-te");
      }
    }),
  );

  it.live("leaves a local program's made-up key alone in an answer, as it can be a word", () =>
    Effect.gen(function* () {
      const { bridge, fake } = yield* setup("claude-translate", (_, response) =>
        replyChat(response, textReply("run ollama")),
      );
      const address = yield* bridge.register(routeFor("claude-translate", fake.url, "ollama"));
      const reply = yield* Effect.promise(() =>
        fetch(`${address.origin}/v1/messages`, {
          method: "POST",
          headers: { "x-api-key": Redacted.value(address.token) },
          body: JSON.stringify(claudeAsk),
        }).then((response) => response.text()),
      );
      assert.include(reply, "run ollama");
    }),
  );

  it.live("refuses a redirect, so the key goes nowhere else", () =>
    Effect.gen(function* () {
      const other = yield* Effect.acquireRelease(
        Effect.promise(() => startFakeProvider((_, response) => replyJson(response, {}))),
        (server) => Effect.promise(server.close),
      );
      for (const kind of Object.keys(KINDS) as Array<Kind>) {
        const { send } = yield* setup(kind, (_, response) => {
          response.writeHead(307, { location: other.url });
          response.end();
        });
        assert.equal((yield* send(claudeAsk)).status, 502);
      }
      assert.equal(other.requests.length, 0);
    }),
  );
});

describe("ApiBridge safety", () => {
  const answer: FakeHandler = (_, response) => replyChat(response, textReply("ok"));

  it.live("sends nothing upstream for a wrong token, a web page or another path", () =>
    Effect.gen(function* () {
      const { post, url, token, address, fake } = yield* setup("claude-translate", answer);
      const rawStatus = (headers: Record<string, string>) =>
        new Promise<number>((resolve, reject) => {
          NodeHttp.request(url, { method: "POST", headers }, (reply) => {
            reply.resume();
            resolve(reply.statusCode!);
          })
            .on("error", reject)
            .end("{}");
        });
      yield* Effect.promise(async () => {
        const status = async (headers: Record<string, string>) =>
          (await post(claudeAsk, headers)).status;
        assert.equal(await status({ authorization: "Bearer mrb_wrong" }), 401);
        assert.equal(await status({ authorization: "" }), 401);
        assert.equal(await status({ origin: "https://example.com" }), 403);
        assert.equal(
          await rawStatus({ host: "localhost:1", authorization: `Bearer ${token}` }),
          403,
        );
        for (const path of ["/v1/models", "/v1/responses", "/v1/messages/count_tokens"]) {
          const reply = await fetch(`${address.origin}${path}`, {
            method: "POST",
            headers: { authorization: `Bearer ${token}` },
            body: "{}",
          });
          assert.equal(reply.status, 404, path);
        }
        assert.equal((await fetch(url, { headers: { "x-api-key": token } })).status, 404);
      });
      assert.equal(fake.requests.length, 0);
    }),
  );

  it.live("answers a broken path instead of stopping the server", () =>
    Effect.gen(function* () {
      const { address, token, send } = yield* setup("claude-translate", answer);
      const { port } = new URL(address.origin);
      const status = yield* Effect.promise(
        () =>
          new Promise<number>((resolve, reject) => {
            NodeHttp.request(
              {
                host: "127.0.0.1",
                port,
                path: "//",
                method: "POST",
                headers: { authorization: `Bearer ${token}` },
              },
              (reply) => {
                reply.resume();
                resolve(reply.statusCode!);
              },
            )
              .on("error", reject)
              .end("{}");
          }),
      );
      assert.equal(status, 404);
      assert.equal((yield* send(claudeAsk)).status, 200);
    }),
  );

  it.live("listens on 127.0.0.1 only", () =>
    Effect.gen(function* () {
      const { address } = yield* setup("claude-translate", answer);
      const lan = Object.values(NodeOS.networkInterfaces())
        .flat()
        .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
      if (!lan) return;
      const reached = yield* Effect.promise(() =>
        fetch(address.origin.replace("127.0.0.1", lan), {
          signal: AbortSignal.timeout(2000),
        }).then(
          () => true,
          () => false,
        ),
      );
      assert.isFalse(reached);
    }),
  );

  it.live("closing the scope removes the token and cuts open requests", () =>
    Effect.gen(function* () {
      const { bridge, fake } = yield* setup("claude-translate", (_, response) =>
        openStream(response),
      );
      const scope = yield* Scope.make();
      const address = yield* bridge
        .register(routeFor("claude-translate", fake.url))
        .pipe(Scope.provide(scope));
      const request = () =>
        fetch(`${address.origin}/v1/messages`, {
          method: "POST",
          headers: { "x-api-key": Redacted.value(address.token) },
          body: JSON.stringify(claudeAsk),
        });
      const open = yield* Effect.promise(request);
      const body = open.text().then(
        (text) => text,
        () => "cut",
      );
      yield* Scope.close(scope, Exit.void);
      assert.notInclude(yield* Effect.promise(() => body), "message_stop");
      assert.equal((yield* Effect.promise(request)).status, 401);
      assert.isTrue(yield* Effect.promise(() => fake.requests[0]!.aborted));
    }),
  );

  it.live("holds the size and request limits", () =>
    Effect.gen(function* () {
      const big = yield* setup("claude-translate", answer, { maxBodyBytes: 100 });
      assert.equal((yield* big.send({ ...claudeAsk, system: "x".repeat(200) })).status, 413);
      const busy = yield* setup("claude-translate", (_, response) => openStream(response), {
        maxRequests: 1,
      });
      yield* Effect.promise(() => busy.post(claudeAsk));
      assert.equal((yield* busy.send(claudeAsk)).status, 429);
    }),
  );

  it.live("two accounts at once never swap keys", () =>
    Effect.gen(function* () {
      const { bridge, fake, post } = yield* setup("claude-translate", answer);
      const other = yield* bridge.register(routeFor("claude-translate", fake.url, "sk-test-other"));
      yield* Effect.promise(() =>
        Promise.all(
          Array.from({ length: 10 }, async (_, index) => {
            const reply =
              index % 2 === 0
                ? await post({ ...claudeAsk, system: "first" })
                : await fetch(`${other.origin}/v1/messages`, {
                    method: "POST",
                    headers: { "x-api-key": Redacted.value(other.token) },
                    body: JSON.stringify({ ...claudeAsk, system: "other" }),
                  });
            await reply.text();
          }),
        ),
      );
      assert.equal(fake.requests.length, 10);
      for (const request of fake.requests) {
        const own = JSON.stringify(request.body).includes('"first"') ? FAKE_KEY : "sk-test-other";
        assert.equal(request.headers.authorization, `Bearer ${own}`);
      }
    }),
  );

  const lines: Array<string> = [];
  const logged = Promise.withResolvers<void>();
  const capture = Logger.make((entry) => {
    lines.push(JSON.stringify([entry.message, String(entry.cause)]));
    if (lines.at(-1)!.includes("API bridge request")) logged.resolve();
  });

  it.live("logs hold no key, token or prompt", () =>
    Effect.gen(function* () {
      const { send, token } = yield* setup("claude-translate", (_, response) =>
        replyJson(response, { error: { message: `no ${FAKE_KEY}` } }, 500),
      );
      yield* send({ ...claudeAsk, system: "SECRET-PROMPT" });
      yield* Effect.promise(() => logged.promise);
      const all = lines.join("\n");
      assert.include(all, "API bridge request");
      for (const secret of [FAKE_KEY, token, "SECRET-PROMPT"]) assert.notInclude(all, secret);
    }).pipe(
      Effect.provide(Logger.layer([capture])),
      Effect.provideService(
        // Request lines are debug level.
        References.MinimumLogLevel,
        "Debug",
      ),
    ),
  );
});
