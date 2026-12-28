import { describe, expect, it } from "vite-plus/test";

import {
  anthropicMessage,
  anthropicToChat,
  anthropicToolNames,
  makeAnthropicWriter,
} from "./anthropic.ts";
import {
  correctiveRemoval,
  DOCUMENT_NOTE,
  flatToolName,
  GEMINI_UNSIGNED,
  IMAGE_NOTE,
  type Removed,
  toChatBody,
} from "./chatRequest.ts";
import { makeChatCollector } from "./chatStream.ts";
import { directAnthropicBody, directResponsesBody } from "./direct.ts";
import { providerFailure } from "./errors.ts";
import { packCarry, unpackCarry } from "./reasoningBlob.ts";
import { makeResponsesWriter, responsesToChat } from "./responses.ts";
import { makeSseParser } from "./sse.ts";
import { chunk, PARALLEL_CALLS, toolCallChunks } from "./testing/fakeProvider.ts";

const options = {
  model: "m",
  quirks: [],
  images: undefined,
  removed: new Set<Removed>(),
};

const messagesOf = (body: Record<string, unknown>) => body.messages as Array<Record<string, any>>;

const claudeRequest = {
  model: "x",
  max_tokens: 32_000,
  system: [
    { type: "text", text: "Be brief." },
    { type: "text", text: "Rules.", cache_control: { type: "ephemeral" } },
  ],
  stop_sequences: ["END"],
  tool_choice: { type: "any" },
  tools: [
    {
      name: "Read",
      description: "read",
      input_schema: { $schema: "x", type: "object", properties: { p: { type: "string" } } },
    },
    { type: "web_search_20250305", name: "web_search" },
  ],
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "look" },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "AAA" } },
      ],
    },
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "hm", signature: "not ours" },
        { type: "text", text: "ok" },
        { type: "tool_use", id: "tu1", name: "Read", input: { p: "a" } },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu1",
          content: [{ type: "text", text: "file body" }],
        },
        { type: "text", text: "now?" },
      ],
    },
  ],
};

describe("Messages to Chat Completions", () => {
  it("keeps the order, joins system text and drops server tools", () => {
    const body = toChatBody(anthropicToChat(claudeRequest, "p"), options);
    const messages = messagesOf(body);
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
    expect(messages[0]!.content).toBe("Be brief.\n\nRules.");
    expect(messages[1]!.content[1].image_url.url).toBe("data:image/png;base64,AAA");
    expect(messages[2]).toEqual({
      role: "assistant",
      content: "ok",
      tool_calls: [
        { id: "tu1", type: "function", function: { name: "Read", arguments: '{"p":"a"}' } },
      ],
    });
    expect(messages[3]).toEqual({ role: "tool", tool_call_id: "tu1", content: "file body" });
    expect(messages[4]!.content).toBe("now?");
    expect((body.tools as Array<any>).map((t) => t.function.name)).toEqual(["Read"]);
    expect((body.tools as Array<any>)[0].function.parameters.$schema).toBeUndefined();
    expect(body).toMatchObject({ tool_choice: "required", stop: ["END"], max_tokens: 32_000 });
  });

  it("gives a tool without arguments the empty properties OpenAI insists on", () => {
    const parameters = (input_schema: unknown) => {
      const request = { ...claudeRequest, tools: [{ name: "Status", input_schema }] };
      const [tool] = toChatBody(anthropicToChat(request, "p"), options).tools as Array<any>;
      return tool.function.parameters;
    };
    expect(parameters({ type: "object" })).toEqual({ type: "object", properties: {} });
    expect(parameters({ type: "object", additionalProperties: false })).toEqual({
      type: "object",
      properties: {},
      additionalProperties: false,
    });
    expect(parameters({})).toEqual({ type: "object", properties: {} });
  });

  it("applies the OpenAI and Mistral quirks", () => {
    const request = anthropicToChat(claudeRequest, "p");
    expect(toChatBody(request, { ...options, quirks: ["max-completion-tokens"] })).toHaveProperty(
      "max_completion_tokens",
      32_000,
    );
    const mistral = toChatBody(request, {
      ...options,
      quirks: ["short-tool-ids", "no-stream-options"],
    });
    const id = messagesOf(mistral)[2]!.tool_calls[0].id;
    expect(id).toMatch(/^[a-z0-9]{9}$/);
    expect(messagesOf(mistral)[3]!.tool_call_id).toBe(id);
    expect(mistral.stream_options).toBeUndefined();
  });

  it("sends images only to models that may take them", () => {
    const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "A" } };
    const request = anthropicToChat(
      {
        messages: [
          { role: "user", content: [{ type: "text", text: "look" }, png] },
          { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read" }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [png] }] },
        ],
      },
      "p",
    );
    const count = (images: boolean | undefined) =>
      JSON.stringify(toChatBody(request, { ...options, images })).split('"image_url":{').length - 1;
    expect(count(true)).toBe(2);
    expect(count(undefined)).toBe(2);
    expect(count(false)).toBe(0);
    const seeing = messagesOf(toChatBody(request, options));
    expect(seeing.map((m) => m.role)).toEqual(["user", "assistant", "tool", "user"]);
    expect(seeing[3]!.content[0].text).toContain("t1");
    expect(JSON.stringify(toChatBody(request, { ...options, images: false }))).toContain(
      IMAGE_NOTE,
    );
  });

  it("moves a late system message into the user turn, after the tool results", () => {
    const messages = messagesOf(
      toChatBody(
        anthropicToChat(
          {
            messages: [
              { role: "user", content: "go" },
              { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read" }] },
              { role: "system", content: "Be careful." },
              {
                role: "user",
                content: [
                  { type: "tool_result", tool_use_id: "t1", content: "no", is_error: true },
                ],
              },
            ],
          },
          "p",
        ),
        options,
      ),
    );
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "user"]);
    expect(messages[2]!.content).toBe("Error: no");
    expect(messages[3]!.content).toBe("<system-reminder>\nBe careful.\n</system-reminder>");
  });

  it("shortens a tool name past 64 characters, and gives Claude Code its own name back", () => {
    const long = `mcp__${"a".repeat(36)}__apply_sensitive_message_label`;
    const ask = {
      tools: [{ name: long, input_schema: { type: "object" } }],
      tool_choice: { type: "tool", name: long },
      messages: [
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: long, input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
      ],
    };
    const body = toChatBody(anthropicToChat(ask, "p"), options);
    const flat = flatToolName(long);
    expect(long.length).toBeGreaterThan(64);
    expect(flat).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect((body.tools as Array<any>)[0].function.name).toBe(flat);
    expect(body.tool_choice).toMatchObject({ function: { name: flat } });
    expect(messagesOf(body)[0]!.tool_calls[0].function.name).toBe(flat);

    const names = anthropicToolNames(ask);
    const collector = makeChatCollector();
    for (const value of toolCallChunks(0, "c", flat, {})) collector.feed(value);
    collector.feed(chunk({}, "tool_calls"));
    const result = collector.end()!;
    const writer = { model: "m", provider: "p", quirks: [], names };
    expect(makeAnthropicWriter(writer).finish(result)).toContain(`"name":"${long}"`);
    expect(anthropicMessage(writer, [], result).content).toMatchObject([{ name: long }]);
  });

  it("says that a document was attached, and sends a plain-text one, also in a tool result", () => {
    const pdf = {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: "A" },
    };
    const plain = {
      type: "document",
      source: { type: "text", media_type: "text/plain", data: "BODY" },
    };
    const messages = messagesOf(
      toChatBody(
        anthropicToChat(
          {
            messages: [
              { role: "user", content: [pdf, plain] },
              { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read" }] },
              {
                role: "user",
                content: [
                  {
                    type: "tool_result",
                    tool_use_id: "t1",
                    content: [{ type: "text", text: "PDF file read: a.pdf" }, pdf, plain],
                  },
                ],
              },
            ],
          },
          "p",
        ),
        options,
      ),
    );
    expect(messages[0]!.content).toBe(`${DOCUMENT_NOTE}\nBODY`);
    expect(messages[2]!.content).toBe(`PDF file read: a.pdf\n${DOCUMENT_NOTE}\nBODY`);
  });

  it("answers a call that has no result", () => {
    const messages = messagesOf(
      toChatBody(
        anthropicToChat(
          {
            messages: [
              { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read" }] },
              { role: "user", content: "stop" },
            ],
          },
          "p",
        ),
        options,
      ),
    );
    expect(messages.map((m) => m.role)).toEqual(["assistant", "tool", "user"]);
  });
});

describe("Responses to Chat Completions", () => {
  const long = "a".repeat(60);
  const codexRequest = {
    instructions: "Base.",
    tools: [
      { type: "function", name: "exec_command", parameters: { type: "object" } },
      {
        type: "namespace",
        name: "mcp__docs",
        tools: [{ type: "function", name: long, parameters: { type: "object" } }],
      },
      { type: "custom", name: "apply_patch", format: { definition: "start: patch" } },
      { type: "web_search" },
      { type: "image_generation" },
    ],
    input: [
      { type: "message", role: "developer", content: [{ type: "input_text", text: "Dev." }] },
      { type: "message", role: "user", content: [{ type: "input_text", text: "go" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Sure." }] },
      { type: "function_call", call_id: "c1", name: long, namespace: "mcp__docs", arguments: "{}" },
      { type: "custom_tool_call", call_id: "c2", name: "apply_patch", input: "*** Patch" },
      { type: "function_call_output", call_id: "c1", output: "one" },
      {
        type: "custom_tool_call_output",
        call_id: "c2",
        output: [
          { type: "input_text", text: "two" },
          { type: "input_image", image_url: "data:image/png;base64,B" },
        ],
      },
      { type: "web_search_call", id: "w" },
      { type: "something_new" },
    ],
  };

  it("flattens namespaces, keeps one assistant turn and drops what it cannot send", () => {
    const { request, tools } = responsesToChat(codexRequest, "p");
    const flat = flatToolName(long, "mcp__docs");
    expect(flat).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(request.tools.map((t) => t.name)).toEqual(["exec_command", flat, "apply_patch"]);
    expect(tools.get(flat)).toMatchObject({ name: long, namespace: "mcp__docs" });
    expect(tools.get("apply_patch")).toMatchObject({ custom: true });
    const messages = messagesOf(toChatBody(request, options));
    expect(messages.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "tool",
      "user",
    ]);
    expect(messages[0]!.content).toBe("Base.\n\nDev.");
    expect(messages[2]!.content).toBe("Sure.");
    expect(messages[2]!.tool_calls.map((c: any) => c.function)).toEqual([
      { name: flat, arguments: "{}" },
      { name: "apply_patch", arguments: '{"input":"*** Patch"}' },
    ]);
  });

  it("asks for one tool at a time and a JSON shape only when Codex does", () => {
    const { request } = responsesToChat(
      {
        ...codexRequest,
        parallel_tool_calls: false,
        text: { format: { type: "json_schema", name: "title", schema: { type: "object" } } },
      },
      "p",
    );
    const body = toChatBody(request, options);
    expect(body.parallel_tool_calls).toBe(false);
    expect(body.response_format).toMatchObject({ type: "json_schema" });
    expect(
      toChatBody(request, { ...options, quirks: ["no-parallel-tool-calls"] }),
    ).not.toHaveProperty("parallel_tool_calls");
  });
});

describe("Chat stream", () => {
  const collect = (chunks: ReadonlyArray<Record<string, unknown>>) => {
    const collector = makeChatCollector();
    for (const value of chunks) collector.feed(value);
    return collector.end();
  };

  it("keeps interleaved parallel calls apart", () => {
    expect(collect(PARALLEL_CALLS)).toMatchObject({
      calls: [
        { id: "call_a", name: "Read", args: '{"file_path":"a.txt"}' },
        { id: "call_b", name: "Bash", args: '{"command":"ls"}' },
      ],
      usage: { input: 200, cached: 100, output: 40 },
    });
  });

  it("joins a piece with no index and no id to the open call", () => {
    const result = collect([
      chunk({ tool_calls: [{ id: "a", function: { name: "Bash", arguments: '{"command":' } }] }),
      chunk({ tool_calls: [{ function: { arguments: '"ls"}' } }] }),
      chunk({}, "tool_calls"),
    ]);
    expect(result!.calls).toEqual([{ id: "a", name: "Bash", args: '{"command":"ls"}' }]);
  });

  it("separates calls that share index 0, and takes object and empty arguments", () => {
    const result = collect([
      chunk({ tool_calls: [{ index: 0, id: "a", function: { name: "A", arguments: { n: 1 } } }] }),
      chunk({ tool_calls: [{ index: 0, id: "b", function: { name: "B", arguments: "" } }] }),
      chunk({}, "stop"),
    ]);
    expect(result!.calls.map((c) => c.args)).toEqual(['{"n":1}', "{}"]);
  });

  it("separates calls without ids by their names, but not a name said again", () => {
    const call = (name: string, args: string, index?: number) => ({
      ...(index === undefined ? {} : { index }),
      id: "",
      function: { name, arguments: args },
    });
    for (const index of [0, undefined]) {
      const calls = (...pieces: ReadonlyArray<ReturnType<typeof call>>) =>
        collect([
          ...pieces.map((piece) => chunk({ tool_calls: [piece] })),
          chunk({}, "tool_calls"),
        ])!.calls.map(({ name, args }) => [name, args]);
      expect(calls(call("Bash", '{"n":1}', index), call("Read", '{"n":2}', index))).toEqual([
        ["Bash", '{"n":1}'],
        ["Read", '{"n":2}'],
      ]);
      expect(calls(call("Bash", '{"n":1}', index), call("Bash", '{"n":2}', index))).toEqual([
        ["Bash", '{"n":1}'],
        ["Bash", '{"n":2}'],
      ]);
      // Some providers name the call in every piece of it, also in an empty last one.
      expect(
        calls(call("Bash", '{"n":', index), call("Bash", "1}", index), call("Bash", "", index)),
      ).toEqual([["Bash", '{"n":1}']]);
    }
  });

  it("never runs a call whose arguments were cut off", () => {
    const cut = chunk({
      tool_calls: [{ index: 1, id: "b", function: { name: "B", arguments: '{"table":"orders",' } }],
    });
    const whole = toolCallChunks(0, "a", "A", { n: 1 });
    expect(collect([...whole, cut, chunk({}, "length")])!.calls.map((c) => c.id)).toEqual(["a"]);
    expect(collect([cut, chunk({}, "length")])!.calls).toEqual([]);
    // Broken JSON in a finished reply goes on as it is, for the program to refuse.
    expect(collect([cut, chunk({}, "tool_calls")])!.calls[0]!.args).toBe('{"table":"orders",');
  });

  it("reads each provider's finish reasons, and never a broken one as a normal ending", () => {
    const endings = (reason: string) => {
      const collector = makeChatCollector();
      collector.feed(chunk({ content: "half an ans" }));
      collector.feed(chunk({}, reason));
      const result = collector.end();
      if (!result) return undefined;
      const claude = makeAnthropicWriter({ model: "m", provider: "p", quirks: [] }).finish(result);
      const codex = makeResponsesWriter({
        model: "m",
        provider: "p",
        name: "Fake",
        quirks: [],
        tools: new Map(),
      }).finish(result);
      return [
        /"stop_reason":"(\w+)"/.exec(claude)![1],
        /"type":"(response\.(?:completed|incomplete|failed))"/.exec(codex)![1],
      ];
    };
    for (const [reason, expected] of [
      ["stop", ["end_turn", "response.completed"]],
      ["length", ["max_tokens", "response.incomplete"]],
      ["model_length", ["max_tokens", "response.incomplete"]],
      ["model_context_window_exceeded", ["max_tokens", "response.incomplete"]],
      ["content_filter", ["refusal", "response.failed"]],
      ["sensitive", ["refusal", "response.failed"]],
      ["network_error", undefined],
      ["insufficient_system_resource", undefined],
      ["aborted", undefined],
      ["abort", undefined],
      ["function_call_filter: MALFORMED_FUNCTION_CALL", undefined],
      ["malformed_function_call", undefined],
      ["repetition", ["max_tokens", "response.incomplete"]],
      ["a_reason_nobody_knows", ["end_turn", "response.completed"]],
      ["error", undefined],
    ] as const) {
      expect(endings(reason), reason).toEqual(expected);
    }
    // With nothing to show for it, a reason nobody knows is a failure.
    expect(collect([chunk({ content: "" }, "a_reason_nobody_knows")])).toBeUndefined();
    expect(collect([chunk({ content: "" }, "stop")])).toMatchObject({ finish: "done" });
  });

  it("shows Mistral's thinking parts as reasoning, and a refusal as text", () => {
    const collector = makeChatCollector();
    expect(
      collector.feed(
        chunk({
          content: [
            { type: "thinking", thinking: [{ type: "text", text: "PONDER" }] },
            { type: "text", text: "Yes." },
          ],
        }),
      ),
    ).toEqual([
      { type: "reasoning", text: "PONDER" },
      { type: "text", text: "Yes." },
    ]);
    expect(collector.feed(chunk({ refusal: "I can't help with that." }))).toEqual([
      { type: "text", text: "I can't help with that." },
    ]);
  });

  it("counts reasoning that a provider reports only in the total", () => {
    const usage = (value: Record<string, unknown>) =>
      collect([chunk({ content: "x" }, "stop"), { choices: [], usage: value }])!.usage;
    const counts = { prompt_tokens: 32, completion_tokens: 9, total_tokens: 171 };
    expect(
      usage({ ...counts, completion_tokens_details: { reasoning_tokens: 130 } }),
    ).toMatchObject({ input: 32, output: 139, reasoning: 130 });
    expect(usage(counts)).toMatchObject({ output: 139, reasoning: 130 });
    expect(usage({ ...counts, total_tokens: 41 })).toMatchObject({ output: 9, reasoning: 0 });
    expect(usage({ completion_tokens: 9, total_tokens: 41 })).toMatchObject({ output: 9 });
  });

  it("gives a call a new id when the chat already has its own", () => {
    const collector = makeChatCollector(["call_0"]);
    const sign = (value: string) => ({ extra_content: { google: { thought_signature: value } } });
    for (const [index, id] of ["call_0", "call_1", "call_1"].entries()) {
      collector.feed(
        chunk({ tool_calls: [{ index, id, function: { name: "A" }, ...sign(`s${index}`) }] }),
      );
    }
    collector.feed(chunk({}, "tool_calls"));
    const { calls, extras } = collector.end()!;
    expect(calls[1]!.id).toBe("call_1");
    expect(new Set(["call_0", ...calls.map((call) => call.id)]).size).toBe(4);
    expect(calls.map((call) => extras![call.id])).toEqual(
      ["s0", "s1", "s2"].map((value) => sign(value).extra_content),
    );
  });

  it("gives up on an event that never ends", () => {
    const parser = makeSseParser(20);
    expect(parser.push("data: one\n\nda")).toMatchObject([{ data: "one" }]);
    expect(parser.push("ta: two\n\n")).toMatchObject([{ data: "two" }]);
    expect(() => parser.push(`data: ${"x".repeat(20)}`)).toThrow();
    const lines = makeSseParser(20);
    lines.push("data: 0123456789\n");
    expect(() => lines.push("data: 0123456789\n")).toThrow();
  });

  it("is unfinished without a finish reason", () => {
    expect(collect(toolCallChunks(0, "a", "Bash", { command: "ls" }))).toBeUndefined();
  });
});

describe("reasoning that goes back", () => {
  const roundTrip = (provider: string, quirks: Parameters<typeof toChatBody>[1]["quirks"]) => {
    const collector = makeChatCollector();
    const writer = makeAnthropicWriter({ model: "m", provider, quirks });
    let out = "";
    for (const value of [
      chunk({ reasoning_content: "Think." }),
      chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "Thi" }] }),
      chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "nk." }] }),
      chunk({ content: "Now." }),
      chunk({
        tool_calls: [
          {
            index: 0,
            id: "c1",
            function: { name: "Bash", arguments: "{}" },
            extra_content: { google: { thought_signature: "SIG" } },
          },
        ],
      }),
      chunk({}, "tool_calls"),
    ]) {
      for (const delta of collector.feed(value)) out += writer.delta(delta);
    }
    out += writer.finish(collector.end()!);
    // Rebuild the assistant blocks as Claude Code sends them back.
    const events = out
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)));
    const content: Array<Record<string, any>> = [];
    for (const event of events) {
      if (event.type === "content_block_start") content.push({ ...event.content_block });
      const delta = event.delta;
      if (delta?.type === "signature_delta") content.at(-1)!.signature = delta.signature;
    }
    return content;
  };

  const sentBack = (
    content: ReadonlyArray<unknown>,
    provider: string,
    quirks: Parameters<typeof toChatBody>[1]["quirks"],
  ) =>
    messagesOf(
      toChatBody(anthropicToChat({ messages: [{ role: "assistant", content }] }, provider), {
        ...options,
        quirks,
      }),
    )[0]!;

  it("returns reasoning_content, reasoning_details and thought signatures", () => {
    for (const [quirk, expected] of [
      ["echo-reasoning-content", { reasoning_content: "Think." }],
      ["echo-reasoning-details", { reasoning_details: [{ text: "Think." }] }],
    ] as const) {
      const content = roundTrip("p", [quirk]);
      expect(sentBack(content, "p", [quirk])).toMatchObject(expected);
    }
    const content = roundTrip("gemini", ["thought-signature"]);
    expect(content.map((block) => block.type)).toEqual([
      "thinking",
      "text",
      "thinking",
      "tool_use",
    ]);
    const call = sentBack(content, "gemini", ["thought-signature"]).tool_calls[0];
    expect(call.extra_content.google.thought_signature).toBe("SIG");
  });

  it("ignores another provider's blob and damaged ones", () => {
    const content = roundTrip("p", ["echo-reasoning-content"]);
    expect(sentBack(content, "other", ["echo-reasoning-content"])).not.toHaveProperty(
      "reasoning_content",
    );
    for (const blob of ["mrv1.!!!", "mrv1.bnVsbA", 7, undefined]) {
      expect(unpackCarry(blob, "p")).toBeUndefined();
    }
    expect(unpackCarry(packCarry("p", { r: "x" }), "p")).toEqual({ r: "x" });
  });

  it("gives an unsigned Gemini call Google's placeholder", () => {
    const call = sentBack([{ type: "tool_use", id: "t", name: "Bash", input: {} }], "gemini", [
      "thought-signature",
    ]).tool_calls[0];
    expect(call.extra_content.google.thought_signature).toBe(GEMINI_UNSIGNED);
  });
});

describe("corrections and errors", () => {
  const body = toChatBody(anthropicToChat(claudeRequest, "p"), options);

  it("removes the field the error names, and nothing it does not have", () => {
    expect(correctiveRemoval(400, body, "max_tokens must be <= 8192")).toBe("tokenLimit");
    // vLLM's words for a prompt that fits and an answer that does not, in three versions.
    for (const refusal of [
      "However, you requested 71670 tokens (39670 in the messages, 32000 in the completion). Please reduce the length of the messages or completion.",
      "However, you requested 32000 output tokens and your prompt contains at least 39670 input tokens, for a total of at least 71670 tokens. Please reduce the length of the input prompt or the number of requested output tokens. (parameter=input_tokens, value=39670)",
      "'max_tokens' or 'max_completion_tokens' is too large: 32000.",
      "`inputs` tokens + `max_new_tokens` must be <= 65536.",
    ]) {
      expect(correctiveRemoval(400, body, refusal), refusal).toBe("tokenLimit");
    }
    expect(correctiveRemoval(400, body, "Your prompt contains 70000 input tokens")).toBeUndefined();
    expect(correctiveRemoval(400, body, "This model does not support image input")).toBe("images");
    expect(correctiveRemoval(400, body, "unknown field stream_options")).toBe("streamOptions");
    expect(correctiveRemoval(400, body, "parallel_tool_calls is not supported")).toBeUndefined();
    expect(correctiveRemoval(400, body, "bad request")).toBeUndefined();
    expect(
      correctiveRemoval(
        400,
        body,
        "Unsupported parameter: 'stop' is not supported with this model.",
      ),
    ).toBe("stop");
    const refused = "No endpoints found that support image input";
    expect(correctiveRemoval(404, body, refused)).toBe("images");
    expect(correctiveRemoval(404, { messages: [] }, refused)).toBeUndefined();
    expect(correctiveRemoval(404, body, "No model takes that max_tokens")).toBeUndefined();
    expect(correctiveRemoval(500, body, "max_tokens")).toBeUndefined();
  });

  it("maps statuses and never repeats the key", () => {
    const failure = (status: number, detail: string) =>
      providerFailure({ provider: "Fake", status, detail, secrets: ["sk-test-secret"] });
    expect(failure(401, "no")).toMatchObject({ status: 403 });
    expect(failure(400, "API key not valid.").message).toContain("rejected the API key");
    expect(failure(402, "x").message).toContain("no credit");
    expect(failure(400, "maximum context length is 8 tokens")).toMatchObject({
      contextTooLong: true,
    });
    expect(failure(500, `boom sk-test-secret ${"y".repeat(900)}`).message).not.toContain(
      "sk-test-secret",
    );
    expect(failure(500, "y".repeat(900)).message.length).toBeLessThan(600);
    expect(failure(302, "")).toMatchObject({ status: 502 });
  });
});

describe("what a provider's refusal means", () => {
  const failure = (detail: string, code?: string) =>
    providerFailure({ provider: "Fake", status: 400, detail, code, secrets: [] });

  it("knows a full chat in each provider's words", () => {
    for (const detail of [
      "This model's maximum context length is 8192 tokens.",
      "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).",
      "This model's maximum prompt length is 131072 but the request contains 537812 tokens.",
      "the request exceeds the available context size (4096 tokens), try increasing it",
      "Invalid request: Your request exceeded model token limit: 131072 (requested: 140000)",
      "Prompt exceeds max length",
      "<400> InternalError.Algo.InvalidParameter: Range of input length should be [1, 98304]",
    ]) {
      expect(failure(detail).contextTooLong, detail).toBe(true);
    }
    expect(failure("no", "exceed_context_size_error").contextTooLong).toBe(true);
    expect(failure("no", "context_length_exceeded").contextTooLong).toBe(true);
    expect(failure("max_tokens must be at most 8192").contextTooLong).toBe(false);
    expect(failure("Range of max_tokens should be [1, 8192]").contextTooLong).toBe(false);
  });

  it("blames the key only when the provider does", () => {
    for (const detail of [
      "API key not valid. Please pass a valid API key.",
      "Incorrect API key provided: sk***.",
      "Missing API key",
      "API key expired. Please renew the API key.",
      "Invalid credentials",
    ]) {
      expect(failure(detail).status, detail).toBe(403);
    }
    expect(failure("no", "invalid_api_key").status).toBe(403);
    expect(
      failure(
        "Invalid schema for function 'mcp__vault__create_api_key': object schema missing properties",
      ),
    ).toMatchObject({ status: 400 });
    expect(failure("Unknown tool get_credentials")).toMatchObject({ status: 400 });
  });
});

describe("direct clean-up", () => {
  const request = {
    model: "m",
    metadata: { user_id: "u" },
    context_management: {},
    output_config: {},
    thinking: { type: "adaptive" },
    tool_choice: { type: "auto" },
    tools: [{ type: "web_search_20250305", name: "web_search" }],
    messages: [
      { role: "user", content: "a" },
      { role: "system", content: "s" },
      { role: "assistant", content: "b" },
      { role: "system", content: "t" },
    ],
  };

  it("passes a full provider unchanged, but for OpenRouter's metadata", () => {
    expect(directAnthropicBody(request, { provider: "anthropic", full: true })).toBe(request);
    expect(directAnthropicBody(request, { provider: "openrouter", full: true })).not.toHaveProperty(
      "metadata",
    );
  });

  it("removes what a basic provider rejects", () => {
    const body = directAnthropicBody(request, { provider: "zai", full: false });
    expect(Object.keys(body).sort()).toEqual(["messages", "model"]);
    expect(body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "s" },
        ],
      },
      { role: "assistant", content: "b" },
      { role: "user", content: [{ type: "text", text: "t" }] },
    ]);
    expect(directResponsesBody({ model: "m", client_metadata: {} })).toEqual({ model: "m" });
  });
});
