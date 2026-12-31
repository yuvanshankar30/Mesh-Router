// oxlint-disable-next-line effecttsgo/node-builtin-import -- Unbundled Node reads the documents as text in dev and tests.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A digest needs no service.
import * as NodeCrypto from "node:crypto";
import { BUILT_IN_SESSION_TYPES, type BuiltInSessionType } from "@meshrouter/contracts/sessionType";

import type { ProviderAdapterRuntimePolicy } from "./ProviderAdapter.ts";

declare const __MESHROUTER_SESSION_TYPES__: Record<BuiltInSessionType, string>;

/** The built-in types' instructions, one Markdown file each in `sessionTypes/`. */
export const BUILT_IN_SESSION_TYPE_INSTRUCTIONS: Record<BuiltInSessionType, string> =
  typeof __MESHROUTER_SESSION_TYPES__ === "object"
    ? __MESHROUTER_SESSION_TYPES__
    : (Object.fromEntries(
        BUILT_IN_SESSION_TYPES.map((type) => [
          type,
          NodeFS.readFileSync(new URL(`./sessionTypes/${type}.md`, import.meta.url), "utf8"),
        ]),
      ) as Record<BuiltInSessionType, string>);

const textEncoder = new TextEncoder();
const byteLength = (value: string) => textEncoder.encode(value).length;

/** Splits text at line ends into parts of at most `maxBytes`, cutting only a line that is longer. */
function splitByBytes(text: string, maxBytes: number): ReadonlyArray<string> {
  const parts: Array<string> = [];
  let part = "";
  const flush = () => {
    if (part.trim() !== "") parts.push(part.trim());
    part = "";
  };
  for (const line of text.split("\n")) {
    if (byteLength(part) + byteLength(line) + 1 > maxBytes) flush();
    if (byteLength(line) + 1 <= maxBytes) {
      part += `${line}\n`;
      continue;
    }
    for (const character of line) {
      if (byteLength(part) + byteLength(character) > maxBytes) flush();
      part += character;
    }
    part += "\n";
  }
  flush();
  return parts;
}

// Names and instructions come from files, so neither may close the block or add lines to its tag.
const attribute = (value: string) =>
  value
    .replaceAll(/[\p{Cc}\p{Zl}\p{Zp}<>"]/gu, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
const body = (value: string) => value.replaceAll(/<(?=\/?session_type)/g, "‹");

/**
 * The thread's session type as instruction blocks, or none when it never had one. Providers that
 * keep instructions in the conversation cannot take them back, so going back to Normal says so.
 */
export function sessionTypeSections(
  policy: Pick<ProviderAdapterRuntimePolicy, "sessionType"> | undefined,
  maxBytes = Number.POSITIVE_INFINITY,
): ReadonlyArray<string> {
  const type = policy?.sessionType;
  if (type === undefined) return [];
  const name = attribute(type.name);
  const open = `<session_type name="${name}">`;
  if (type.instructions.trim() === "") {
    // Plan has no text here where the provider's own plan mode brings it.
    const now =
      name === "Plan"
        ? "This chat works in plan mode now."
        : "This chat has no session type instructions now.";
    return [
      `${open}\n${now} Any session type instructions from earlier turns no longer apply.\n</session_type>`,
    ];
  }
  const head = `The user chose what this chat works as. Follow these instructions in every turn until a later session_type block replaces them. They replace any earlier one. What the user asks in the chat comes first where they differ.`;
  // Room for the tags, the head and the part counter.
  const parts = splitByBytes(body(type.instructions), maxBytes - byteLength(open + head) - 64);
  return parts.map((part, index) =>
    [
      parts.length === 1
        ? open
        : `<session_type name="${name}" part="${index + 1} of ${parts.length}">`,
      ...(index === 0 ? [`${head}\n`] : []),
      part,
      "</session_type>",
    ].join("\n"),
  );
}

/** Told in a message that the agent may not have read, or that may no longer be in the history. */
export const SESSION_TYPE_UNSURE = "";

/**
 * The session type as a message, for a conversation where another one is in force. Providers with
 * the instructions in the system prompt need it: a process that still runs background work keeps
 * the prompt it started with, and a message that once named a type outlives that process.
 */
export function sessionTypeUpdate(input: {
  readonly policy: Pick<ProviderAdapterRuntimePolicy, "sessionType">;
  /** What the native session was opened with, or undefined where that is not known. */
  readonly openedWith: Pick<ProviderAdapterRuntimePolicy, "sessionType"> | undefined;
  /** The `digest` of the last update in this conversation's messages, if there ever was one. */
  readonly told: string | undefined;
}): { readonly text: string; readonly digest: string } | undefined {
  const textOf = (policy: Pick<ProviderAdapterRuntimePolicy, "sessionType">) =>
    sessionTypeSections(policy).join("\n\n");
  const digestOf = (text: string) =>
    NodeCrypto.createHash("sha256").update(text).digest("base64url");
  const text = textOf(input.policy);
  if (text === "") return undefined;
  const digest = digestOf(text);
  const inForce =
    input.told ??
    (input.openedWith === undefined ? SESSION_TYPE_UNSURE : digestOf(textOf(input.openedWith)));
  return digest === inForce ? undefined : { text, digest };
}
