import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import type { ChatAttachment } from "@meshrouter/contracts/chatAttachment";
import { assistantCitationsToPlainText } from "@meshrouter/shared/assistantCitations";
import { replaceComposerContextReferences } from "@meshrouter/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@meshrouter/shared/composerInlineTokens";
import { voiceMessageDuration } from "@meshrouter/shared/speech";
import { truncate } from "@meshrouter/shared/String";

import { collectComposerModelMentions } from "../composerModelMentions.ts";

export interface ThreadTitleSeedInput {
  readonly text: string;
  readonly attachments: ReadonlyArray<
    Pick<ChatAttachment, "type" | "name" | "sizeBytes" | "mimeType">
  >;
  readonly fallbackLabels?: ReadonlyArray<string | null | undefined>;
}

function normalizeTitleSeed(value: string): string {
  // Mentioned macOS paths can be NFD; titles show them composed.
  return assistantCitationsToPlainText(value).trim().replace(/\s+/gu, " ").normalize("NFC");
}

function modelMentionsAsSlugs(value: string): string {
  let result = "";
  let cursor = 0;
  for (const mention of collectComposerModelMentions(value)) {
    result += value.slice(cursor, mention.start) + mention.model;
    cursor = mention.end;
  }
  return result + value.slice(cursor);
}

function attachedImagesTitle(count: number, resolve: M): string {
  return count === 1 ? resolve(msg("Attached image")) : resolve(msg("Attached images"));
}

export function threadTitleTextFromPrompt(value: string, resolve: M = mSource): string {
  const imageIds = new Set<string>();
  const prose = replaceComposerContextReferences(value, (reference) => {
    if (reference.kind === "image") {
      imageIds.add(reference.contextId);
      return "";
    }
    return reference.label;
  });
  return (
    normalizeTitleSeed(modelMentionsAsSlugs(composerFileLinksToPlainText(prose))) ||
    (imageIds.size > 0 ? attachedImagesTitle(imageIds.size, resolve) : "")
  );
}

export function deriveThreadTitleSeed(input: ThreadTitleSeedInput, resolve: M = mSource): string {
  const text = threadTitleTextFromPrompt(input.text, resolve);
  if (text.length > 0) {
    return truncate(text);
  }

  const images = input.attachments.filter((attachment) => attachment.type === "image");
  if (images.length > 0) {
    return attachedImagesTitle(images.length, resolve);
  }

  const first = input.attachments[0];
  if (first && voiceMessageDuration(first) !== null) return resolve(msg("Voice"));
  const attachmentName = normalizeTitleSeed(first?.name ?? "");
  if (attachmentName.length > 0) {
    return truncate(resolve(msg`File: ${{ name: attachmentName }}`));
  }

  for (const label of input.fallbackLabels ?? []) {
    const normalized = normalizeTitleSeed(label ?? "");
    if (normalized.length > 0) {
      return truncate(normalized);
    }
  }

  return resolve(msg("New thread"));
}

/**
 * A chat's title as people see it. The stored title of a chat without one stays "New thread": the
 * server compares it to know that the chat still needs a title. This device may have stored it in
 * its own language.
 */
export function shownThreadTitle(title: string, resolve: M = mSource): string {
  return title === "New thread" || title === resolve(msg("New thread"))
    ? resolve(msg("New chat"))
    : title;
}
