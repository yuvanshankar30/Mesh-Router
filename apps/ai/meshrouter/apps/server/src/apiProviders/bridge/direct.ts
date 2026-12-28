/** The provider's own format passes through; this only removes what it would reject. */
import { isClientTool } from "./anthropic.ts";
import { isRecord, list, records, type Json } from "./json.ts";

const asBlocks = (content: unknown): ReadonlyArray<unknown> =>
  typeof content === "string" ? [{ type: "text", text: content }] : list(content);

/** A system message inside the conversation joins the user turn around it. */
const moveSystemMessages = (messages: ReadonlyArray<unknown>): Array<unknown> => {
  const out: Array<unknown> = [];
  for (const message of messages) {
    if (!isRecord(message) || message.role !== "system") {
      out.push(message);
      continue;
    }
    const previous = out.at(-1);
    if (isRecord(previous) && previous.role === "user") {
      out[out.length - 1] = {
        ...previous,
        content: [...asBlocks(previous.content), ...asBlocks(message.content)],
      };
    } else {
      out.push({ role: "user", content: asBlocks(message.content) });
    }
  }
  return out;
};

export const directAnthropicBody = (
  body: Json,
  options: { readonly provider: string; readonly full: boolean },
): Json => {
  if (options.full) {
    if (options.provider !== "openrouter") return body;
    const { metadata: _metadata, ...rest } = body;
    return rest;
  }
  const {
    metadata: _metadata,
    context_management: _management,
    output_config: _output,
    thinking,
    tools,
    tool_choice: choice,
    ...rest
  } = body;
  const kept = records(tools).filter(isClientTool);
  return {
    ...rest,
    ...(Array.isArray(rest.messages) ? { messages: moveSystemMessages(rest.messages) } : {}),
    ...(isRecord(thinking) && thinking.type === "enabled" ? { thinking } : {}),
    ...(kept.length > 0
      ? { tools: kept, ...(choice === undefined ? {} : { tool_choice: choice }) }
      : {}),
  };
};

export const directResponsesBody = (body: Json): Json => {
  const { client_metadata: _metadata, ...rest } = body;
  return rest;
};
