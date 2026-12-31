// oxlint-disable effecttsgo/global-timers -- Runs in the browser and in a WebView, without an Effect runtime.
import type {
  PreviewAnnotationPayload,
  PreviewAnnotationPoint,
  PreviewAnnotationRect,
} from "@meshrouter/contracts/ipc";

import type {
  PreviewStreamInput,
  PreviewStreamInspectAnswer,
  PreviewStreamInspectInput,
  PreviewStreamViewport,
} from "./serverBrowserStream.ts";

const INSPECT_TIMEOUT_MS = 4_000;
const PICTURE_TIMEOUT_MS = 10_000;

/** Where something is on the page, and the part of the page it can show in: a pane or a frame. */
export interface PageBox extends PreviewAnnotationRect {
  /** Missing from an older server. */
  readonly clip?: PreviewAnnotationRect;
}

/** What a click on the page picked, as the server read it. Every string is the page's own word. */
export interface InspectedElement {
  readonly tag: string;
  readonly id: string;
  readonly classes: string;
  readonly box: PageBox;
  readonly url: string;
  readonly title: string;
  readonly selector: string;
  readonly text: string;
  readonly html: string;
  /** Parts of the element nobody can see on the page, which the server left out of `html`. */
  readonly hidden: number;
  readonly styles: Readonly<Record<string, string>>;
  readonly role: string;
  readonly name: string;
  readonly component: string | null;
  readonly file: string | null;
  readonly line: number | null;
}

export type HoveredElement = Pick<InspectedElement, "tag" | "id" | "classes" | "box">;

export interface InspectedPage {
  /** Changes when another document loads or the page moves to another path. */
  readonly document: string;
  readonly url: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  /** Where each anchor is now; null once its element left the page. */
  readonly boxes: Readonly<Record<string, PageBox | null>>;
}

type Answer = Readonly<Record<string, unknown>> | null;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);

const readRect = (value: unknown): PreviewAnnotationRect | null => {
  if (typeof value !== "object" || value === null) return null;
  const { x, y, width, height } = value as PreviewAnnotationRect;
  return [x, y, width, height].every(finite) ? { x, y, width, height } : null;
};

const readBox = (value: unknown): PageBox | null => {
  const rect = readRect(value);
  const clip = rect && readRect((value as PageBox).clip);
  return clip ? { ...rect, clip } : rect;
};

export function readAnchorBox(answer: Answer): PageBox | null {
  return readBox(answer?.box);
}

/** The document an answer is about; empty from an older server. */
export const readAnswerDocument = (answer: Answer) => text(answer?.document);

export function readHoveredElement(answer: Answer): HoveredElement | null {
  const box = readBox(answer?.box);
  if (!answer || !box || !text(answer.tag)) return null;
  return { tag: text(answer.tag), id: text(answer.id), classes: text(answer.classes), box };
}

export function readInspectedElement(answer: Answer): InspectedElement | null {
  const hovered = readHoveredElement(answer);
  if (!answer || !hovered) return null;
  const { styles, hidden, line } = answer;
  return {
    ...hovered,
    url: text(answer.url),
    title: text(answer.title),
    selector: text(answer.selector),
    text: text(answer.text),
    html: text(answer.html),
    hidden: finite(hidden) ? (hidden as number) : 0,
    styles: Object.fromEntries(
      Object.entries(styles ?? {}).filter(([, value]) => typeof value === "string"),
    ) as Record<string, string>,
    role: text(answer.role),
    name: text(answer.name),
    component: text(answer.component) || null,
    file: text(answer.file) || null,
    line: finite(line) ? (line as number) : null,
  };
}

export function readInspectedPage(answer: Answer): InspectedPage | null {
  if (!answer || !finite(answer.width) || !finite(answer.height)) return null;
  return {
    document: text(answer.document),
    url: text(answer.url),
    title: text(answer.title),
    width: answer.width as number,
    height: answer.height as number,
    boxes: Object.fromEntries(
      Object.entries(answer.boxes ?? {}).map(([id, box]) => [id, readBox(box)]),
    ),
  };
}

export interface BrowserAnnotationLink {
  /** The server said it answers questions; a drop of the stream does not take that back. */
  readonly supported: () => boolean;
  /** Null when the server is too old, the page did not answer, or the stream dropped. */
  readonly ask: (
    question: Omit<PreviewStreamInspectInput, "type" | "id">,
  ) => Promise<Readonly<Record<string, unknown>> | null>;
  /** The size the page renders at, in its own pixels; null before the first frame. */
  readonly viewport: () => PreviewStreamViewport | null;
  /** Set once the server says it answers questions, and null while the stream is down. */
  readonly connect: (send: ((input: PreviewStreamInput) => boolean) | null) => void;
  readonly answered: (answer: PreviewStreamInspectAnswer) => void;
  readonly resized: (viewport: PreviewStreamViewport) => void;
  /** The stream painted a frame. */
  readonly changed: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/** Pairs questions about a streamed page with their answers. */
export function createBrowserAnnotationLink(): BrowserAnnotationLink {
  const waiting = new Map<string, (value: PreviewStreamInspectAnswer["value"]) => void>();
  const listeners = new Set<() => void>();
  let send: ((input: PreviewStreamInput) => boolean) | null = null;
  let viewport: PreviewStreamViewport | null = null;
  let supported = false;
  let nextId = 0;
  const changed = () => {
    for (const listener of listeners) listener();
  };
  return {
    supported: () => supported,
    viewport: () => viewport,
    ask: (question) => {
      if (!send) return Promise.resolve(null);
      nextId += 1;
      const id = String(nextId);
      if (!send({ type: "inspect", id, ...question })) return Promise.resolve(null);
      return new Promise((resolve) => {
        const timer = setTimeout(
          () => waiting.get(id)?.(null),
          question.what === "picture" ? PICTURE_TIMEOUT_MS : INSPECT_TIMEOUT_MS,
        );
        waiting.set(id, (value) => {
          clearTimeout(timer);
          waiting.delete(id);
          resolve(value);
        });
      });
    },
    connect: (next) => {
      send = next;
      supported ||= next !== null;
      if (!next) for (const settle of waiting.values()) settle(null);
      changed();
    },
    answered: ({ id, value }) => waiting.get(id)?.(value),
    resized: (next) => {
      viewport = next;
      changed();
    },
    changed,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type BrowserAnnotationMark =
  | {
      readonly kind: "element";
      readonly id: string;
      readonly element: InspectedElement;
      readonly rect: PreviewAnnotationRect;
      /** The picture does not show it: the page or a pane has scrolled past it. */
      readonly outOfView?: boolean;
    }
  | { readonly kind: "box"; readonly id: string; readonly rect: PreviewAnnotationRect }
  | {
      readonly kind: "stroke";
      readonly id: string;
      readonly color: string;
      readonly width: number;
      readonly points: ReadonlyArray<PreviewAnnotationPoint>;
      readonly bounds: PreviewAnnotationRect;
    }
  | { readonly kind: "note"; readonly id: string; readonly text: string };

const elementStyles = (element: InspectedElement, outOfView = false) =>
  [
    ...(outOfView ? ["scrolled out of view: the picture does not show this element"] : []),
    `size: ${Math.round(element.box.width)}px by ${Math.round(element.box.height)}px`,
    ...Object.entries(element.styles)
      .filter(([, value]) => value !== "")
      .map(([name, value]) => `${name}: ${value};`),
    ...(element.role ? [`role: ${element.role}`] : []),
    ...(element.name ? [`accessible name: ${element.name}`] : []),
    ...(element.text ? [`text: ${element.text}`] : []),
    ...(element.hidden > 0 ? [`hidden parts left out of the html: ${element.hidden}`] : []),
  ].join("\n");

/** The same payload the desktop app's picker makes, so chats read both alike. */
export function browserAnnotationPayload(input: {
  readonly id: string;
  readonly createdAt: string;
  readonly pageUrl: string;
  readonly pageTitle: string | null;
  readonly marks: ReadonlyArray<BrowserAnnotationMark>;
  readonly screenshot: PreviewAnnotationPayload["screenshot"];
}): PreviewAnnotationPayload {
  const { marks, createdAt, pageUrl, pageTitle } = input;
  const notes = marks.flatMap((mark) => (mark.kind === "note" ? [mark.text] : []));
  return {
    id: input.id,
    pageUrl,
    pageTitle,
    comment: notes.length > 1 ? notes.map((note) => `- ${note}`).join("\n") : (notes[0] ?? ""),
    elements: marks.flatMap((mark) => {
      if (mark.kind !== "element") return [];
      const { element } = mark;
      return [
        {
          id: mark.id,
          rect: mark.rect,
          element: {
            pageUrl: element.url || pageUrl,
            pageTitle: element.title || pageTitle,
            tagName: element.tag,
            selector: element.selector || null,
            htmlPreview: element.html,
            componentName: element.component,
            source: element.file
              ? {
                  functionName: element.component,
                  fileName: element.file,
                  lineNumber: element.line,
                  columnNumber: null,
                }
              : null,
            stack: [],
            styles: elementStyles(element, mark.outOfView),
            pickedAt: createdAt,
          },
        },
      ];
    }),
    regions: marks.flatMap((mark) =>
      mark.kind === "box" ? [{ id: mark.id, rect: mark.rect }] : [],
    ),
    strokes: marks.flatMap((mark) => {
      if (mark.kind !== "stroke") return [];
      const { id, color, width, points, bounds } = mark;
      return [{ id, color, width, points, bounds }];
    }),
    styleChanges: [],
    screenshot: input.screenshot,
    createdAt,
  };
}
