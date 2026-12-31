/** OpenAI Responses (Codex) in and out of the shared Chat Completions core. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- ids.
import * as NodeCrypto from "node:crypto";

import type { ApiProviderQuirk } from "@meshrouter/shared/apiProviders";

import {
  type ChatMessage,
  type ChatPart,
  type ChatRequest,
  type ChatTool,
  DOCUMENT_NOTE,
  flatToolName,
  joinText,
  textPart,
  type ToolCall,
} from "./chatRequest.ts";
import type { ChatDelta, ChatResult, Usage } from "./chatStream.ts";
import { type BridgeFailure, filtered, isFinalFailure } from "./errors.ts";
import { isRecord, parseJson, record, records, text, type Json } from "./json.ts";
import { type Carry, mergeCarry, packCarry, unpackCarry } from "./reasoningBlob.ts";
import { formatSse } from "./sse.ts";

export interface ToolOrigin {
  readonly name: string;
  readonly namespace?: string | undefined;
  /** A freeform tool, which takes plain text instead of JSON. */
  readonly custom?: boolean | undefined;
}

const FREEFORM_PARAMETERS = {
  type: "object",
  properties: { input: { type: "string" } },
  required: ["input"],
};

const convertTools = (value: unknown, origins: Map<string, ToolOrigin>): Array<ChatTool> => {
  const tools: Array<ChatTool> = [];
  const add = (tool: Json, namespace?: string) => {
    if (tool.type !== "function" && tool.type !== "custom") return;
    const custom = tool.type === "custom";
    const name = text(tool.name);
    const flat = flatToolName(name, namespace);
    origins.set(flat, { name, namespace, custom });
    const grammar = text(record(tool.format).definition);
    tools.push({
      name: flat,
      description: [text(tool.description), custom && grammar ? `Input format:\n${grammar}` : ""]
        .filter(Boolean)
        .join("\n\n"),
      parameters: custom ? FREEFORM_PARAMETERS : (tool.parameters ?? { type: "object" }),
    });
  };
  for (const tool of records(value)) {
    if (tool.type === "namespace") {
      for (const inner of records(tool.tools)) add(inner, text(tool.name));
    } else {
      add(tool);
    }
  }
  return tools;
};

const contentParts = (content: unknown): Array<ChatPart> => {
  if (typeof content === "string") return [textPart(content)];
  return records(content).flatMap((part): Array<ChatPart> => {
    if (part.type === "input_image") {
      const url = text(part.image_url) || text(record(part.image_url).url);
      return url ? [{ type: "image", url }] : [];
    }
    if (part.type === "input_file") return [textPart(DOCUMENT_NOTE)];
    const value = text(part.text) || text(part.refusal);
    return value ? [textPart(value)] : [];
  });
};

interface Turn {
  text: string;
  calls: Array<ToolCall>;
  carry: Carry | undefined;
}

export interface ResponsesConversion {
  readonly request: ChatRequest;
  /** Flat function name to the tool Codex declared. */
  readonly tools: ReadonlyMap<string, ToolOrigin>;
}

export const responsesToChat = (body: Json, provider: string): ResponsesConversion => {
  const origins = new Map<string, ToolOrigin>();
  const tools = convertTools(body.tools, origins);
  let system = text(body.instructions);
  const messages: Array<ChatMessage> = [];
  // Codex lists reasoning, text and each call as separate items; they are one assistant turn.
  let turn: Turn | undefined;
  const assistant = (): Turn => (turn ??= { text: "", calls: [], carry: undefined });
  const close = () => {
    if (turn) messages.push({ role: "assistant", ...turn });
    turn = undefined;
  };

  const input =
    typeof body.input === "string"
      ? [{ type: "message", role: "user", content: body.input } as Json]
      : records(body.input);
  for (const item of input) {
    const type = text(item.type) || "message";
    if (type === "reasoning") {
      assistant().carry = mergeCarry(
        assistant().carry,
        unpackCarry(item.encrypted_content, provider),
      );
    } else if (type === "function_call" || type === "custom_tool_call") {
      const custom = type === "custom_tool_call";
      assistant().calls.push({
        id: text(item.call_id),
        name: flatToolName(text(item.name), text(item.namespace) || undefined),
        args: custom
          ? JSON.stringify({ input: text(item.input) })
          : // Some providers refuse a history with broken JSON in it.
            isRecord(parseJson(text(item.arguments)))
            ? text(item.arguments)
            : "{}",
      });
    } else if (type === "function_call_output" || type === "custom_tool_call_output") {
      close();
      const output = isRecord(item.output) ? (item.output.content ?? item.output) : item.output;
      const parts =
        typeof output === "string" || Array.isArray(output)
          ? contentParts(output)
          : [textPart(JSON.stringify(output ?? ""))];
      messages.push({
        role: "tool",
        callId: text(item.call_id),
        text: joinText(parts),
        images: parts.flatMap((part) => (part.type === "image" ? [part.url] : [])),
      });
    } else if (type === "message") {
      const parts = contentParts(item.content);
      if (item.role === "assistant") {
        assistant().text += joinText(parts);
      } else if (item.role === "system" || item.role === "developer") {
        close();
        if (messages.length === 0) {
          system = [system, joinText(parts)].filter(Boolean).join("\n\n");
        } else {
          messages.push({ role: "system", text: joinText(parts) });
        }
      } else {
        close();
        messages.push({ role: "user", parts });
      }
    }
  }
  close();

  const choice = body.tool_choice;
  const format = record(record(body.text).format);
  return {
    tools: origins,
    request: {
      system,
      messages,
      tools,
      toolChoice:
        choice === "auto" || choice === "none" || choice === "required"
          ? choice
          : isRecord(choice) && text(choice.name)
            ? { name: flatToolName(text(choice.name), text(choice.namespace) || undefined) }
            : undefined,
      oneToolAtATime: body.parallel_tool_calls === false,
      maxTokens: typeof body.max_output_tokens === "number" ? body.max_output_tokens : undefined,
      temperature: typeof body.temperature === "number" ? body.temperature : undefined,
      topP: typeof body.top_p === "number" ? body.top_p : undefined,
      responseFormat:
        format.type === "json_schema"
          ? {
              type: "json_schema",
              json_schema: {
                name: text(format.name) || "output",
                schema: format.schema,
                ...(typeof format.strict === "boolean" ? { strict: format.strict } : {}),
              },
            }
          : undefined,
    },
  };
};

const responsesUsage = (usage: Usage) => ({
  input_tokens: usage.input + usage.cached,
  input_tokens_details: { cached_tokens: usage.cached },
  output_tokens: usage.output,
  output_tokens_details: { reasoning_tokens: usage.reasoning },
  total_tokens: usage.input + usage.cached + usage.output,
});

const id = (prefix: string) => `${prefix}_${NodeCrypto.randomUUID().replaceAll("-", "")}`;

export interface ResponsesWriterOptions {
  readonly model: string;
  readonly provider: string;
  /** The provider's name, for the person. */
  readonly name: string;
  readonly quirks: ReadonlyArray<ApiProviderQuirk>;
  readonly tools: ReadonlyMap<string, ToolOrigin>;
}

export const makeResponsesWriter = (options: ResponsesWriterOptions) => {
  const echo = options.quirks.includes("echo-reasoning-content");
  const echoDetails = options.quirks.includes("echo-reasoning-details");
  const signsCalls = options.quirks.includes("thought-signature");
  const responseId = id("resp");
  let outputIndex = 0;
  let open: { type: "message" | "reasoning"; id: string; text: string } | undefined;

  const event = (type: string, data: Json) => formatSse(type, { type, ...data });
  const response = (status: string, extra: Json = {}) => ({
    id: responseId,
    object: "response",
    model: options.model,
    status,
    ...extra,
  });
  const added = (item: unknown) =>
    event("response.output_item.added", { output_index: outputIndex, item });
  const done = (item: unknown) =>
    event("response.output_item.done", { output_index: outputIndex++, item });

  const reasoningItem = (itemId: string, thought: string, carry: Carry) => ({
    type: "reasoning",
    id: itemId,
    summary: thought ? [{ type: "summary_text", text: thought }] : [],
    encrypted_content: packCarry(options.provider, {
      ...(echo && thought ? { r: thought } : {}),
      ...carry,
    }),
  });

  const close = (carry: Carry = {}) => {
    if (!open) return "";
    const { type, id: itemId, text: content } = open;
    open = undefined;
    if (type === "reasoning") return done(reasoningItem(itemId, content, carry));
    return done({
      type: "message",
      id: itemId,
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: content, annotations: [] }],
    });
  };

  const callItem = (call: ToolCall) => {
    const origin = options.tools.get(call.name) ?? { name: call.name };
    const base = {
      call_id: call.id,
      name: origin.name,
      ...(origin.namespace ? { namespace: origin.namespace } : {}),
      status: "completed",
    };
    if (!origin.custom) {
      return { type: "function_call", id: id("fc"), ...base, arguments: call.args };
    }
    const args = record(parseJson(call.args));
    return {
      type: "custom_tool_call",
      id: id("ctc"),
      ...base,
      input: typeof args.input === "string" ? args.input : call.args,
    };
  };

  const fail = (failure: BridgeFailure) =>
    event("response.failed", {
      response: response("failed", {
        error: {
          code: failure.contextTooLong
            ? "context_length_exceeded"
            : isFinalFailure(failure)
              ? // The one code Codex shows as it is, without trying five more times.
                "invalid_prompt"
              : failure.status === 429
                ? "rate_limit_exceeded"
                : "server_error",
          message: failure.message,
        },
      }),
    });

  return {
    start: () => event("response.created", { response: response("in_progress", { output: [] }) }),

    delta(piece: ChatDelta): string {
      const type = piece.type === "text" ? "message" : "reasoning";
      let out = "";
      if (open?.type !== type) {
        out += close();
        open = { type, id: id(type === "message" ? "msg" : "rs"), text: "" };
        out +=
          type === "message"
            ? added({
                type,
                id: open.id,
                role: "assistant",
                status: "in_progress",
                content: [],
              }) +
              event("response.content_part.added", {
                item_id: open.id,
                output_index: outputIndex,
                content_index: 0,
                part: { type: "output_text", text: "", annotations: [] },
              })
            : added({ type, id: open.id, summary: [] }) +
              event("response.reasoning_summary_part.added", {
                item_id: open.id,
                output_index: outputIndex,
                summary_index: 0,
                part: { type: "summary_text", text: "" },
              });
      }
      open.text += piece.text;
      const where = { item_id: open.id, output_index: outputIndex, delta: piece.text };
      return (
        out +
        (type === "message"
          ? event("response.output_text.delta", { ...where, content_index: 0 })
          : event("response.reasoning_summary_text.delta", { ...where, summary_index: 0 }))
      );
    },

    finish(result: ChatResult): string {
      const carry: Carry = {
        ...(echoDetails && result.details ? { d: result.details } : {}),
        ...(signsCalls && result.extras ? { x: result.extras } : {}),
      };
      let out = "";
      if (open?.type === "reasoning") {
        out += close(carry);
      } else {
        out += close();
        if (carry.d || carry.x) {
          const item = reasoningItem(id("rs"), "", carry);
          out += added(item) + done(item);
        }
      }
      for (const call of result.calls) {
        const item = callItem(call);
        out += added(item) + done(item);
      }
      const usage = responsesUsage(result.usage);
      if (result.calls.length > 0 || result.finish === "done") {
        return out + event("response.completed", { response: response("completed", { usage }) });
      }
      // Codex takes "incomplete, content_filter" for a lost connection and pays for it again.
      if (result.finish === "filtered") return out + fail(filtered(options.name));
      return (
        out +
        event("response.incomplete", {
          response: response("incomplete", {
            incomplete_details: { reason: "max_output_tokens" },
            usage,
          }),
        })
      );
    },

    fail,
    ping: () => event("response.in_progress", { response: response("in_progress") }),
  };
};
