/** The provider's own format passes through; this only removes what it would reject. */
import { isClientTool } from "./anthropic.ts";
import { isRecord, list, record, records, type Json } from "./json.ts";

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
  options: { readonly provider: string; readonly full: boolean; readonly pi?: boolean | undefined },
): Json => {
  // Pi says "thinking off" for Default, which would turn off what the model does on its own.
  if (options.pi && record(body.thinking).type === "disabled") {
    const { thinking: _thinking, ...rest } = body;
    return directAnthropicBody(rest, options);
  }
  if (options.full) {
    if (options.provider !== "openrouter") return body;
    const { metadata: _metadata, ...rest } = body;
    return rest;
  }
  const {
    metadata: _metadata,
    context_management: _management,
    output_config: output,
    thinking,
    tools,
    tool_choice: choice,
    ...rest
  } = body;
  const kept = records(tools).filter(isClientTool);
  const { effort } = record(output);
  return {
    ...rest,
    ...(effort === undefined ? {} : { output_config: { effort } }),
    ...(Array.isArray(rest.messages) ? { messages: moveSystemMessages(rest.messages) } : {}),
    ...(isRecord(thinking) && thinking.type === "enabled" ? { thinking } : {}),
    ...(kept.length > 0
      ? { tools: kept, ...(choice === undefined ? {} : { tool_choice: choice }) }
      : {}),
  };
};

export const directResponsesBody = (body: Json): Json => {
  const { client_metadata: _metadata, ...rest } = body;
  // Codex's word for Default; the provider picks its own level.
  return record(rest.reasoning).effort === "default" ? withoutEffort(rest) : rest;
};

/** The level a Messages or Responses body asks for. */
export const askedEffort = (body: Json): unknown =>
  record(body.output_config).effort ?? record(body.reasoning).effort;

/** A Messages or Responses body with no effort, and nothing else changed. */
export const withoutEffort = (body: Json): Json => {
  const out: Record<string, unknown> = { ...body };
  for (const field of ["output_config", "reasoning"]) {
    if (!isRecord(out[field])) continue;
    const { effort: _effort, ...kept } = record(out[field]);
    if (Object.keys(kept).length > 0) out[field] = kept;
    else delete out[field];
  }
  return out as Json;
};
