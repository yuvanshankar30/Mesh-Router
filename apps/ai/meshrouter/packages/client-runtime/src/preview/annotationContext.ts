import {
  COMPOSER_CONTEXT_ELEMENT_STYLES_MAX_CHARS,
  COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS,
  COMPOSER_CONTEXT_PREVIEW_ELEMENTS_MAX,
  COMPOSER_CONTEXT_PREVIEW_STYLE_CHANGES_MAX,
  COMPOSER_CONTEXT_SHORT_STRING_MAX_CHARS,
  type ComposerContextId,
  type PreviewAnnotationContextRecord,
} from "@meshrouter/contracts/composerContext";
import type { PreviewAnnotationPayload } from "@meshrouter/contracts/ipc";
import {
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@meshrouter/shared/composerContextReferences";
import { graphemeCutIndex, trimCutPrefix } from "@meshrouter/shared/String";
import { type M, mSource, msg } from "gt-i18n";

import {
  clampContextText,
  clampOptionalShortString,
  clampPageTitle,
  clampPageUrl,
  normalizeElementContextSelection,
  truncateString,
} from "./elementContext.ts";

const PREVIEW_LABEL_MAX_CHARS = 48;

/** Without `resolve` the fallback stays English, for records sent to the agent. */
export function previewAnnotationContextLabel(
  annotation: PreviewAnnotationPayload,
  resolve?: M,
): string {
  const comment = annotation.comment.trim().replace(/\s+/g, " ");
  if (comment) {
    if (comment.length <= PREVIEW_LABEL_MAX_CHARS) return comment;
    const characters = Array.from(comment);
    let end = 0;
    for (let units = 0; units + characters[end]!.length < PREVIEW_LABEL_MAX_CHARS; end++) {
      units += characters[end]!.length;
    }
    end = graphemeCutIndex(characters, end);
    return `${trimCutPrefix(characters.slice(0, end).join(""), characters[end] ?? "")}…`;
  }
  const fallback = msg("Preview annotation");
  return annotation.pageTitle?.trim() || (resolve ?? mSource)(fallback);
}

export function previewAnnotationContextId(annotationId: string): ComposerContextId {
  return toKindScopedComposerContextId("preview-annotation", annotationId);
}

// Stored in the record and read by the agent, so it stays English.
function previewAnnotationTargetSummary(annotation: PreviewAnnotationPayload): string {
  const parts: string[] = [];
  const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
  if (annotation.elements.length > 0)
    parts.push(plural(annotation.elements.length, "selected element"));
  if (annotation.regions.length > 0) parts.push(plural(annotation.regions.length, "marked region"));
  if (annotation.strokes.length > 0) parts.push(plural(annotation.strokes.length, "drawing"));
  return parts.join(", ");
}

export function previewAnnotationContextRecord(
  annotation: PreviewAnnotationPayload,
  options?: { screenshotContextId?: string | undefined },
): PreviewAnnotationContextRecord {
  // The screenshot still shows every target; the record keeps as many as it can hold.
  const targets = annotation.elements
    .flatMap((target) => {
      const element = normalizeElementContextSelection(target.element);
      return element ? [{ id: target.id, element }] : [];
    })
    .slice(0, COMPOSER_CONTEXT_PREVIEW_ELEMENTS_MAX);
  const styleChanges = annotation.styleChanges.slice(0, COMPOSER_CONTEXT_PREVIEW_STYLE_CHANGES_MAX);
  return {
    version: 1,
    contextId: previewAnnotationContextId(annotation.id),
    kind: "preview-annotation",
    label: sanitizeComposerContextLabel(
      previewAnnotationContextLabel(annotation),
      "preview-annotation",
    ),
    annotationId: annotation.id,
    pageUrl: clampPageUrl(annotation.pageUrl),
    pageTitle: clampPageTitle(annotation.pageTitle),
    comment: clampContextText(
      annotation.comment.trim(),
      COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS,
    ),
    targetSummary: previewAnnotationTargetSummary(annotation),
    styleChanges: styleChanges.map((change) =>
      truncateString(
        `${change.property}: ${change.previousValue || "(unset)"} → ${change.value}`,
        COMPOSER_CONTEXT_SHORT_STRING_MAX_CHARS,
      ),
    ),
    ...(targets.length > 0
      ? {
          elements: targets.map((target) => target.element),
          elementIds: targets.map((target) => target.id),
        }
      : {}),
    styleChangeDetails: styleChanges.map((change) => ({
      ...change,
      selector: clampOptionalShortString(change.selector),
      previousValue: truncateString(
        change.previousValue,
        COMPOSER_CONTEXT_ELEMENT_STYLES_MAX_CHARS,
      ),
      value: truncateString(change.value, COMPOSER_CONTEXT_ELEMENT_STYLES_MAX_CHARS),
    })),
    ...(annotation.regions.length > 0 ? { regionCount: annotation.regions.length } : {}),
    ...(annotation.strokes.length > 0 ? { strokeCount: annotation.strokes.length } : {}),
    ...(options?.screenshotContextId !== undefined
      ? { screenshotContextId: toKindScopedComposerContextId("image", options.screenshotContextId) }
      : {}),
  };
}
