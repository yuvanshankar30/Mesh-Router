// oxlint-disable effecttsgo/global-timers -- Playwright page work runs in promises, outside the Effect clock.
import { graphemePrefix } from "@meshrouter/shared/graphemes";
import type { CDPSession } from "playwright-core";

import { rawAsset } from "../rawAsset.ts";

const INSPECT_PAGE_SCRIPT = rawAsset("preview/inspectPage.raw.js");
const INSPECT_COMPONENT_SCRIPT = rawAsset("preview/inspectComponent.raw.js");
const INSPECT_WORLD = "mesh-preview-inspect";
const INSPECT_TIMEOUT_MS = 2_000;
// The page's own script runs here, so a page can only cost the pick its component name.
const COMPONENT_TIMEOUT_MS = 500;
const MAX_ANCHORS = 500;

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

// Zero-width, direction, tag and variation characters can carry words a person never sees.
const INVISIBLE = /[\p{Cf}\u{fe00}-\u{fe0f}\u{e0100}-\u{e01ef}]/gu;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

const pageText = (value: unknown, limit: number) =>
  typeof value === "string"
    ? graphemePrefix(value.replace(INVISIBLE, "").replace(CONTROL, " "), limit)
    : "";

/** One line, so page text cannot pose as another line of what the agent reads. */
const pageLine = (value: unknown, limit = 300) =>
  pageText(value, limit * 4)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);

const timed = <A>(work: Promise<A>, limitMs: number): Promise<A | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  return Promise.race([work.catch(() => null), late]).finally(() => clearTimeout(timer));
};

const runInWorld = async (
  cdp: CDPSession,
  expression: string,
  returnByValue: boolean,
): Promise<{ readonly value?: unknown; readonly objectId?: string }> => {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
    worldName: INSPECT_WORLD,
  });
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
    contextId: executionContextId,
    expression,
    returnByValue,
  });
  if (exceptionDetails) throw new Error("The page could not be inspected.");
  return result;
};

const readComponent = async (cdp: CDPSession, backendNodeId: number) => {
  // Without a context this resolves in the page's own world, where frameworks keep their notes.
  const { object } = await cdp.send("DOM.resolveNode", { backendNodeId });
  if (!object.objectId) return null;
  const { result } = await cdp.send("Runtime.callFunctionOn", {
    objectId: object.objectId,
    functionDeclaration: INSPECT_COMPONENT_SCRIPT,
    returnByValue: true,
  });
  void cdp.send("Runtime.releaseObject", { objectId: object.objectId }).catch(() => undefined);
  const found = asRecord(result.value);
  const line = found.line;
  return {
    component: pageLine(found.component, 120) || null,
    file: pageLine(found.file) || null,
    line: typeof line === "number" && Number.isSafeInteger(line) && line >= 0 ? line : null,
  };
};

const readAccessibility = async (cdp: CDPSession, backendNodeId: number) => {
  const { nodes } = await cdp.send("Accessibility.getPartialAXTree", {
    backendNodeId,
    fetchRelatives: false,
  });
  const node = nodes.find((candidate) => candidate.backendDOMNodeId === backendNodeId) ?? nodes[0];
  return {
    role: node?.ignored ? "" : pageLine(node?.role?.value, 60),
    name: node?.ignored ? "" : pageLine(node?.name?.value),
  };
};

/**
 * Answers a viewer's question about its page without touching the page: what is under a point, or
 * where the elements its marks hang on are now. Null when the page has no answer in time.
 * Anchors live as long as `cdp`, which has a world of its own in the page.
 */
export const inspectPage = async (
  cdp: CDPSession,
  message: Record<string, unknown>,
): Promise<Record<string, unknown> | null> => {
  const { what } = message;
  if (what !== "hover" && what !== "anchor" && what !== "pick" && what !== "page") return null;
  const anchor = typeof message.anchor === "string" ? message.anchor.slice(0, 64) : "";
  if ((what === "anchor" || what === "pick") && anchor === "") return null;
  const input = {
    what,
    x: Number(message.x) || 0,
    y: Number(message.y) || 0,
    anchor,
    anchors: Array.isArray(message.anchors)
      ? message.anchors.filter((id) => typeof id === "string").slice(0, MAX_ANCHORS)
      : [],
  };
  const answer = await timed(
    runInWorld(cdp, `(${INSPECT_PAGE_SCRIPT})(${JSON.stringify(input)})`, true),
    INSPECT_TIMEOUT_MS,
  );
  if (!answer?.value) return null;
  const found = asRecord(answer.value);
  if (what === "anchor") return found;
  if (what === "page")
    return { ...found, url: pageLine(found.url, 2048), title: pageLine(found.title) };
  const label = {
    tag: pageLine(found.tag, 60),
    id: pageLine(found.id, 80),
    classes: pageLine(found.classes, 120),
    box: found.box,
  };
  if (what === "hover") return label;
  const backendNodeId = await timed(
    runInWorld(
      cdp,
      `globalThis.meshRouterInspect.get(${JSON.stringify(anchor)}).deref()`,
      false,
    ).then(async ({ objectId }) => {
      if (!objectId) return null;
      const { node } = await cdp.send("DOM.describeNode", { objectId });
      void cdp.send("Runtime.releaseObject", { objectId }).catch(() => undefined);
      return node.backendNodeId;
    }),
    INSPECT_TIMEOUT_MS,
  );
  const [component, accessibility] = backendNodeId
    ? await Promise.all([
        timed(readComponent(cdp, backendNodeId), COMPONENT_TIMEOUT_MS),
        timed(readAccessibility(cdp, backendNodeId), COMPONENT_TIMEOUT_MS),
      ])
    : [null, null];
  return {
    ...label,
    document: found.document,
    url: pageLine(found.url, 2048),
    title: pageLine(found.title),
    selector: pageLine(found.selector, 500),
    text: pageLine(found.text),
    html: pageText(found.html, 4_000),
    hidden: found.hidden,
    styles: Object.fromEntries(
      Object.entries(asRecord(found.styles)).map(([name, value]) => [name, pageLine(value)]),
    ),
    role: accessibility?.role ?? "",
    name: accessibility?.name ?? "",
    component: component?.component ?? null,
    file: component?.file ?? null,
    line: component?.line ?? null,
  };
};
