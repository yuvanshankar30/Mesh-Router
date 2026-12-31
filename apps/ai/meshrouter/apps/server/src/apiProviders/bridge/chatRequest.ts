/**
 * The one request both programs are turned into, and the Chat Completions body made from it,
 * with each provider's quirks.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a pure hash for short tool ids.
import * as NodeCrypto from "node:crypto";

import type { ApiProviderQuirk } from "@meshrouter/shared/apiProviders";

import { isRecord, type Json } from "./json.ts";
import type { Carry } from "./reasoningBlob.ts";

export type ChatPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly url: string };

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  /** JSON text. */
  readonly args: string;
}

export type ChatMessage =
  | { readonly role: "system"; readonly text: string }
  | { readonly role: "user"; readonly parts: ReadonlyArray<ChatPart> }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly calls: ReadonlyArray<ToolCall>;
      readonly carry?: Carry | undefined;
    }
  | {
      readonly role: "tool";
      readonly callId: string;
      readonly text: string;
      readonly images: ReadonlyArray<string>;
    };

export interface ChatTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
}

export interface ChatRequest {
  readonly system: string;
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly tools: ReadonlyArray<ChatTool>;
  readonly toolChoice?: "auto" | "none" | "required" | { readonly name: string } | undefined;
  /** True only when the program asked for one call at a time. */
  readonly oneToolAtATime?: boolean | undefined;
  readonly maxTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  readonly stop?: ReadonlyArray<string> | undefined;
  readonly responseFormat?: unknown;
  /** The level the person picked; absent for Default. */
  readonly effort?: string | undefined;
}

/** What a corrective retry has taken out of the body. */
export type Removed =
  | "tokenLimit"
  | "images"
  | "streamOptions"
  | "parallelToolCalls"
  | "responseFormat"
  | "stop"
  | "effort";

export const IMAGE_NOTE = "[Image left out: this model cannot see images.]";
export const DOCUMENT_NOTE = "[A document was attached; this provider takes text only.]";
/** Google's documented value for a call it did not sign. */
export const GEMINI_UNSIGNED = "skip_thought_signature_validator";

export const textPart = (text: string): ChatPart => ({ type: "text", text });

export const joinText = (parts: ReadonlyArray<ChatPart>): string =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

export const cleanSchema = (schema: unknown): unknown => {
  if (!isRecord(schema)) return schema;
  const { $schema: _schema, ...rest } = schema;
  if (isRecord(rest.properties)) {
    rest.properties = Object.fromEntries(
      Object.entries(rest.properties).map(([name, value]) => [name, cleanSchema(value)]),
    );
  }
  if (rest.items !== undefined) rest.items = cleanSchema(rest.items);
  return rest;
};

/** OpenAI refuses the whole request when one tool's object has no `properties`. */
const toolParameters = (schema: unknown): unknown => {
  const clean = cleanSchema(schema);
  return isRecord(clean) &&
    (clean.type === undefined || clean.type === "object") &&
    !isRecord(clean.properties)
    ? { ...clean, type: "object", properties: {} }
    : clean;
};

/** The function name a provider sees: 64 safe characters at most. */
export const flatToolName = (name: string, namespace?: string): string => {
  const joined = namespace ? `${namespace}__${name}` : name;
  if (/^[A-Za-z0-9_-]{1,64}$/.test(joined)) return joined;
  const hash = NodeCrypto.createHash("sha256").update(joined).digest("hex").slice(0, 8);
  return `${joined.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 55)}_${hash}`;
};

// Mistral accepts only nine letters and digits, and both sides of a call must still match.
const shortId = (id: string) =>
  NodeCrypto.createHash("sha256").update(id).digest("hex").slice(0, 9);

export interface ChatBodyOptions {
  readonly model: string;
  readonly quirks: ReadonlyArray<ApiProviderQuirk>;
  /** False when the model is known not to see images. */
  readonly images: boolean | undefined;
  readonly removed: ReadonlySet<Removed>;
}

const chatMessages = (request: ChatRequest, options: ChatBodyOptions): Array<Json> => {
  const quirks = new Set(options.quirks);
  const noImages = options.images === false || options.removed.has("images");
  const id = quirks.has("short-tool-ids") ? shortId : (value: string) => value;
  const out: Array<Json> = [];
  if (request.system) out.push({ role: "system", content: request.system });

  // Held back until the next assistant turn, so tool results always come first.
  let user: Array<ChatPart> = [];
  let unanswered = new Set<string>();

  const flush = () => {
    for (const callId of unanswered) {
      out.push({ role: "tool", tool_call_id: id(callId), content: "No result." });
    }
    unanswered = new Set();
    if (user.length === 0) return;
    const parts = user.map((part) =>
      part.type === "image" && noImages ? textPart(IMAGE_NOTE) : part,
    );
    user = [];
    out.push({
      role: "user",
      content: parts.every((part) => part.type === "text")
        ? parts.map((part) => (part as { text: string }).text).join("\n")
        : parts.map((part) =>
            part.type === "text" ? part : { type: "image_url", image_url: { url: part.url } },
          ),
    });
  };

  for (const message of request.messages) {
    if (message.role === "system") {
      // Several chat templates reject a system message after the first one.
      user.push(textPart(`<system-reminder>\n${message.text}\n</system-reminder>`));
    } else if (message.role === "user") {
      user.push(...message.parts);
    } else if (message.role === "tool") {
      if (!unanswered.delete(message.callId)) {
        // Its call is gone from the history, and a result without one is rejected.
        user.push(textPart(`Tool result:\n${message.text}`));
      } else {
        const images = noImages ? [] : message.images;
        const note = message.images.length === 0 ? "" : noImages ? IMAGE_NOTE : "";
        out.push({
          role: "tool",
          tool_call_id: id(message.callId),
          content:
            [message.text, note].filter(Boolean).join("\n") ||
            (images.length > 0 ? "[Image: sent in the next message.]" : ""),
        });
        if (images.length > 0) {
          user.push(
            textPart(`Images from the result of tool call ${id(message.callId)}:`),
            ...images.map((url): ChatPart => ({ type: "image", url })),
          );
        }
      }
    } else {
      if (!message.text && message.calls.length === 0) continue;
      flush();
      const carry = message.carry;
      unanswered = new Set(message.calls.map((call) => call.id));
      out.push({
        role: "assistant",
        content: message.text || (message.calls.length > 0 ? null : ""),
        ...(quirks.has("echo-reasoning-content") && carry?.r ? { reasoning_content: carry.r } : {}),
        ...(quirks.has("echo-reasoning-details") && carry?.d ? { reasoning_details: carry.d } : {}),
        ...(message.calls.length > 0
          ? {
              tool_calls: message.calls.map((call, index) => {
                // Only the first call of a turn carries a Gemini signature.
                const extra = quirks.has("thought-signature")
                  ? (carry?.x?.[call.id] ??
                    (index === 0 && !carry?.x
                      ? { google: { thought_signature: GEMINI_UNSIGNED } }
                      : undefined))
                  : undefined;
                return {
                  id: id(call.id),
                  type: "function",
                  function: { name: call.name, arguments: call.args },
                  ...(extra === undefined ? {} : { extra_content: extra }),
                };
              }),
            }
          : {}),
      });
    }
  }
  flush();
  return out;
};

export const toChatBody = (request: ChatRequest, options: ChatBodyOptions): Json => {
  const quirks = new Set(options.quirks);
  const { removed } = options;
  const limit = quirks.has("max-completion-tokens") ? "max_completion_tokens" : "max_tokens";
  const choice = request.toolChoice;
  return {
    model: options.model,
    messages: chatMessages(request, options),
    stream: true,
    ...(quirks.has("no-stream-options") || removed.has("streamOptions")
      ? {}
      : { stream_options: { include_usage: true } }),
    ...(request.maxTokens && !removed.has("tokenLimit") ? { [limit]: request.maxTokens } : {}),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.topP === undefined ? {} : { top_p: request.topP }),
    // The bridge ends the text itself where the provider won't.
    ...(request.stop?.length && !quirks.has("no-stop") && !removed.has("stop")
      ? { stop: request.stop }
      : {}),
    ...(request.responseFormat && !removed.has("responseFormat")
      ? { response_format: request.responseFormat }
      : {}),
    ...(request.effort && !removed.has("effort")
      ? quirks.has("reasoning-object")
        ? { reasoning: { effort: request.effort } }
        : { reasoning_effort: request.effort }
      : {}),
    ...(request.tools.length > 0
      ? {
          tools: request.tools.map((tool) => ({
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: toolParameters(tool.parameters),
            },
          })),
          ...(choice === undefined
            ? {}
            : {
                tool_choice:
                  typeof choice === "string"
                    ? choice
                    : { type: "function", function: { name: choice.name } },
              }),
          ...(request.oneToolAtATime &&
          !quirks.has("no-parallel-tool-calls") &&
          !removed.has("parallelToolCalls")
            ? { parallel_tool_calls: false }
            : {}),
        }
      : {}),
  };
};

/** An error that names the effort field. `reasoning_content` and the like do not match. */
export const EFFORT_REFUSAL = /reasoning_effort|output_config|\beffort\b|\breasoning\b/i;

/**
 * What to take out after a refusal, going by the field the error names. Undefined when nothing
 * more can be removed.
 */
export const correctiveRemoval = (
  status: number,
  body: Json,
  error: string,
): Removed | undefined => {
  if (![400, 404, 422].includes(status)) return undefined;
  const messages = JSON.stringify(body.messages ?? []);
  const candidates: ReadonlyArray<readonly [Removed, boolean, RegExp]> = [
    [
      "tokenLimit",
      "max_tokens" in body || "max_completion_tokens" in body,
      // vLLM and OpenRouter name only the parts: "39670 in the messages, 32000 in the completion".
      /max_(completion_|output_|new_)?tokens|in the (completion|output)|requested (\d+ )?output tokens/i,
    ],
    [
      "images",
      messages.includes('"type":"image_url"'),
      /image|vision|multi-?modal|content[^.]{0,40}must be a string/i,
    ],
    ["streamOptions", "stream_options" in body, /stream_options|include_usage/i],
    ["parallelToolCalls", "parallel_tool_calls" in body, /parallel_tool_calls/i],
    ["responseFormat", "response_format" in body, /response_format|json_schema/i],
    ["stop", "stop" in body, /\bstop(_sequences?)?\b/i],
    ["effort", "reasoning_effort" in body || "reasoning" in body, EFFORT_REFUSAL],
  ];
  const found = candidates.find(([, present, pattern]) => present && pattern.test(error))?.[0];
  // OpenRouter answers 404 when no model it has takes images. Any other 404 is a wrong model.
  return status === 404 && found !== "images" ? undefined : found;
};
