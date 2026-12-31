/** Anthropic Messages (Claude Code) in and out of the shared Chat Completions core. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- message ids.
import * as NodeCrypto from "node:crypto";

import type { ApiProviderQuirk } from "@meshrouter/shared/apiProviders";

import {
  type ChatMessage,
  type ChatPart,
  type ChatRequest,
  DOCUMENT_NOTE,
  flatToolName,
  joinText,
  textPart,
  type ToolCall,
} from "./chatRequest.ts";
import type { ChatDelta, ChatResult, Usage } from "./chatStream.ts";
import { anthropicErrorType, type BridgeFailure } from "./errors.ts";
import { isRecord, list, parseJson, record, records, text, type Json } from "./json.ts";
import { type Carry, mergeCarry, packCarry, unpackCarry } from "./reasoningBlob.ts";
import { formatSse } from "./sse.ts";

const imageUrl = (block: Json): string | undefined => {
  const source = record(block.source);
  if (source.type === "base64" && source.data) {
    return `data:${text(source.media_type) || "image/png"};base64,${text(source.data)}`;
  }
  return text(source.url) || undefined;
};

const userPart = (block: Json): ChatPart | undefined => {
  if (block.type === "text") return textPart(text(block.text));
  if (block.type === "document") {
    const source = record(block.source);
    return textPart((source.type === "text" && text(source.data)) || DOCUMENT_NOTE);
  }
  if (block.type !== "image") return undefined;
  const url = imageUrl(block);
  return url ? { type: "image", url } : undefined;
};

const toolResult = (block: Json): ChatMessage => {
  const parts =
    typeof block.content === "string"
      ? [textPart(block.content)]
      : records(block.content).flatMap((part) => userPart(part) ?? []);
  const body = joinText(parts);
  return {
    role: "tool",
    callId: text(block.tool_use_id),
    text: block.is_error === true ? `Error: ${body}` : body,
    images: parts.flatMap((part) => (part.type === "image" ? [part.url] : [])),
  };
};

const convertMessage = (message: Json, provider: string): Array<ChatMessage> => {
  const blocks =
    typeof message.content === "string"
      ? [{ type: "text", text: message.content } as Json]
      : records(message.content);
  const joined = () =>
    blocks
      .filter((block) => block.type === "text")
      .map((block) => text(block.text))
      .join("");
  if (message.role === "system") return [{ role: "system", text: joined() }];
  if (message.role === "assistant") {
    let carry: Carry | undefined;
    for (const block of blocks) {
      if (block.type === "thinking" || block.type === "redacted_thinking") {
        carry = mergeCarry(carry, unpackCarry(block.signature ?? block.data, provider));
      }
    }
    return [
      {
        role: "assistant",
        text: joined(),
        calls: blocks
          .filter((block) => block.type === "tool_use")
          .map((block) => ({
            id: text(block.id),
            name: flatToolName(text(block.name)),
            args: JSON.stringify(record(block.input)),
          })),
        carry,
      },
    ];
  }
  const results = blocks.filter((block) => block.type === "tool_result").map(toolResult);
  const parts = blocks.flatMap((block) => userPart(block) ?? []);
  return parts.length > 0 ? [...results, { role: "user", parts }] : results;
};

const systemText = (system: unknown): string =>
  typeof system === "string"
    ? system
    : records(system)
        .filter((block) => block.type === "text")
        .map((block) => text(block.text))
        .join("\n\n");

/** Server tools (web search and the like) run at Anthropic, so no other provider has them. */
export const isClientTool = (tool: Json): boolean =>
  tool.type === undefined || tool.type === "custom";

const clientTools = (body: Json) =>
  records(body.tools).filter((tool) => isClientTool(tool) && isRecord(tool.input_schema));

/** Claude Code's own name for each tool whose name the provider sees shortened. */
export const anthropicToolNames = (body: Json): ReadonlyMap<string, string> =>
  new Map(clientTools(body).map((tool) => [flatToolName(text(tool.name)), text(tool.name)]));

export const anthropicToChat = (body: Json, provider: string): ChatRequest => {
  let system = systemText(body.system);
  const messages: Array<ChatMessage> = [];
  for (const message of records(body.messages).flatMap((m) => convertMessage(m, provider))) {
    if (message.role === "system" && messages.length === 0) {
      system = [system, message.text].filter(Boolean).join("\n\n");
    } else {
      messages.push(message);
    }
  }
  const choice = record(body.tool_choice);
  const format = record(record(body.output_config).format);
  return {
    system,
    messages,
    tools: clientTools(body).map((tool) => ({
      name: flatToolName(text(tool.name)),
      description: text(tool.description),
      parameters: tool.input_schema,
    })),
    toolChoice:
      body.tool_choice === undefined
        ? undefined
        : choice.type === "any"
          ? "required"
          : choice.type === "none"
            ? "none"
            : choice.type === "tool"
              ? { name: flatToolName(text(choice.name)) }
              : "auto",
    oneToolAtATime: choice.disable_parallel_tool_use === true,
    maxTokens: typeof body.max_tokens === "number" ? body.max_tokens : undefined,
    temperature: typeof body.temperature === "number" ? body.temperature : undefined,
    topP: typeof body.top_p === "number" ? body.top_p : undefined,
    stop: list(body.stop_sequences).flatMap((stop) => text(stop) || []),
    responseFormat:
      format.type === "json_schema"
        ? { type: "json_schema", json_schema: { name: "output", schema: format.schema } }
        : undefined,
  };
};

export const anthropicStopReason = (result: ChatResult): string => {
  if (result.calls.length > 0) return "tool_use";
  if (result.finish === "length") return "max_tokens";
  return result.finish === "filtered" ? "refusal" : "end_turn";
};

const anthropicUsage = (usage: Usage) => ({
  input_tokens: usage.input,
  output_tokens: usage.output,
  cache_read_input_tokens: usage.cached,
  cache_creation_input_tokens: 0,
});

export const anthropicErrorBody = (failure: BridgeFailure) => ({
  type: "error",
  error: {
    type: anthropicErrorType(failure.status),
    // The wording Claude Code acts on by compacting the chat.
    message: failure.contextTooLong ? "capability_rejected: prompt_too_long" : failure.message,
  },
});

export interface AnthropicWriterOptions {
  readonly model: string;
  readonly provider: string;
  readonly quirks: ReadonlyArray<ApiProviderQuirk>;
  /** From `anthropicToolNames`. */
  readonly names?: ReadonlyMap<string, string> | undefined;
}

const messageId = () => `msg_${NodeCrypto.randomUUID().replaceAll("-", "")}`;

const messageShell = (model: string, content: ReadonlyArray<unknown>) => ({
  id: messageId(),
  type: "message",
  role: "assistant",
  model,
  content,
  stop_reason: null as string | null,
  stop_sequence: null,
  usage: anthropicUsage({ input: 0, cached: 0, output: 0, reasoning: 0 }),
});

const toolUse = (options: AnthropicWriterOptions, call: ToolCall, input: unknown) => ({
  type: "tool_use",
  id: call.id,
  name: options.names?.get(call.name) ?? call.name,
  input,
});

/** The streamed form: text goes out as it arrives, tool calls whole at the end, in order. */
export const makeAnthropicWriter = (options: AnthropicWriterOptions) => {
  const echo = options.quirks.includes("echo-reasoning-content");
  const echoDetails = options.quirks.includes("echo-reasoning-details");
  const signsCalls = options.quirks.includes("thought-signature");
  let open: "text" | "thinking" | undefined;
  let index = 0;
  let thought = "";

  const start = (block: unknown) =>
    formatSse("content_block_start", {
      type: "content_block_start",
      index,
      content_block: block,
    });
  const delta = (value: unknown) =>
    formatSse("content_block_delta", { type: "content_block_delta", index, delta: value });
  const stop = () => {
    open = undefined;
    return formatSse("content_block_stop", { type: "content_block_stop", index: index++ });
  };
  const thinkingStart = () => start({ type: "thinking", thinking: "", signature: "" });
  const close = (carry: Carry = {}) => {
    if (open === undefined) return "";
    if (open === "text") return stop();
    const signature = packCarry(options.provider, {
      ...(echo && thought ? { r: thought } : {}),
      ...carry,
    });
    thought = "";
    return delta({ type: "signature_delta", signature }) + stop();
  };

  return {
    start: () =>
      formatSse("message_start", {
        type: "message_start",
        message: messageShell(options.model, []),
      }),

    delta(piece: ChatDelta): string {
      const kind = piece.type === "text" ? "text" : "thinking";
      let out = "";
      if (open !== kind) {
        out += close();
        open = kind;
        out += kind === "text" ? start({ type: "text", text: "" }) : thinkingStart();
      }
      if (kind === "thinking") thought += piece.text;
      return (
        out +
        delta(
          kind === "text"
            ? { type: "text_delta", text: piece.text }
            : { type: "thinking_delta", thinking: piece.text },
        )
      );
    },

    finish(result: ChatResult): string {
      const carry: Carry = {
        ...(echoDetails && result.details ? { d: result.details } : {}),
        ...(signsCalls && result.extras ? { x: result.extras } : {}),
      };
      let out = "";
      if (open === "thinking") {
        out += close(carry);
      } else {
        out += close();
        if (carry.d || carry.x) {
          open = "thinking";
          out += thinkingStart() + close(carry);
        }
      }
      for (const call of result.calls) {
        out +=
          start(toolUse(options, call, {})) +
          delta({ type: "input_json_delta", partial_json: call.args }) +
          stop();
      }
      return (
        out +
        formatSse("message_delta", {
          type: "message_delta",
          delta: { stop_reason: anthropicStopReason(result), stop_sequence: null },
          usage: anthropicUsage(result.usage),
        }) +
        formatSse("message_stop", { type: "message_stop" })
      );
    },

    /** No message_stop: a broken reply must never look like a finished one. */
    fail: (failure: BridgeFailure) => formatSse("error", anthropicErrorBody(failure)),
    ping: () => formatSse("ping", { type: "ping" }),
  };
};

/** The whole reply, for a request that did not ask for a stream. */
export const anthropicMessage = (
  options: AnthropicWriterOptions,
  deltas: ReadonlyArray<ChatDelta>,
  result: ChatResult,
) => {
  const of = (type: ChatDelta["type"]) =>
    deltas
      .filter((piece) => piece.type === type)
      .map((piece) => piece.text)
      .join("");
  const thinking = of("reasoning");
  const answer = of("text");
  const carry: Carry = {
    ...(thinking && options.quirks.includes("echo-reasoning-content") ? { r: thinking } : {}),
    ...(result.details && options.quirks.includes("echo-reasoning-details")
      ? { d: result.details }
      : {}),
    ...(result.extras && options.quirks.includes("thought-signature") ? { x: result.extras } : {}),
  };
  return {
    ...messageShell(options.model, [
      ...(thinking || carry.d || carry.x
        ? [{ type: "thinking", thinking, signature: packCarry(options.provider, carry) }]
        : []),
      ...(answer ? [{ type: "text", text: answer }] : []),
      // Claude Code refuses text it cannot parse, as it does in a stream.
      ...result.calls.map((call) => toolUse(options, call, parseJson(call.args) ?? call.args)),
    ]),
    stop_reason: anthropicStopReason(result),
    usage: anthropicUsage(result.usage),
  };
};
