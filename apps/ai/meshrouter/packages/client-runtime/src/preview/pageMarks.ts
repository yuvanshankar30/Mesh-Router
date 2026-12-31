// oxlint-disable effecttsgo/global-timers -- Runs in the browser and in a WebView, without an Effect runtime.
import type { PreviewAnnotationPoint, PreviewAnnotationRect } from "@meshrouter/contracts/ipc";

import { type AnnotationMark, paintMark } from "./annotationMarks.ts";
import {
  type BrowserAnnotationLink,
  type BrowserAnnotationMark,
  createBrowserAnnotationLink,
  type HoveredElement,
  type InspectedElement,
  type InspectedPage,
  type PageBox,
  readAnchorBox,
  readAnswerDocument,
  readHoveredElement,
  readInspectedElement,
  readInspectedPage,
} from "./browserAnnotation.ts";
import type { PreviewStreamViewport } from "./serverBrowserStream.ts";

export type PageMark =
  | { readonly id: string; readonly element: InspectedElement }
  | { readonly id: string; readonly element?: undefined; readonly mark: AnnotationMark };

type MarkList = ReadonlyArray<PageMark>;
type Boxes = Readonly<Record<string, PageBox | null>>;

/** The first three clear every mark, the others only the ones they are about. */
export type MarksClearedReason =
  | "page-changed"
  | "page-resized"
  | "page-scrolled"
  | "frame-scrolled"
  | "element-gone";

export interface PageMarksState {
  readonly marks: MarkList;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly hovered: HoveredElement | null;
  readonly supported: boolean;
  readonly viewport: PreviewStreamViewport | null;
  /** Where each mark's element was when it was marked, and where it is now. */
  readonly origins: Boxes;
  readonly boxes: Boxes;
}

export interface PageMarksEvents {
  readonly pageUrl: () => string;
  /** `keptId` is the one mark that stays, finished or not: it was made on the page that shows now. */
  readonly onCleared: (
    reason: MarksClearedReason,
    hadMarks: boolean,
    keptId: string | null,
  ) => void;
}

const FOLLOW_INTERVAL_MS = 100;
// A frame can arrive before the page's own script knows how far it scrolled.
const ASKS_AFTER_LAST_FRAME = 2;
export const ELEMENT_COLOR = "#2563eb";
const NO_OFFSET: PreviewAnnotationPoint = { x: 0, y: 0 };

export function markOffset({ origins, boxes }: PageMarksState, id: string, now: Boxes = boxes) {
  const from = origins[id];
  const to = now[id];
  return from && to ? { x: to.x - from.x, y: to.y - from.y } : NO_OFFSET;
}

export function markRect(
  state: PageMarksState,
  mark: PageMark,
  now: Boxes = state.boxes,
): PreviewAnnotationRect {
  if (mark.element) return now[mark.id] ?? mark.element.box;
  const { bounds } = mark.mark;
  const offset = markOffset(state, mark.id, now);
  return { ...bounds, x: bounds.x + offset.x, y: bounds.y + offset.y };
}

/** The part of a rectangle inside another, or null when none of it is. */
function visiblePart(
  rect: PreviewAnnotationRect,
  clip: PreviewAnnotationRect,
): PreviewAnnotationRect | null {
  const x = Math.max(rect.x, clip.x);
  const y = Math.max(rect.y, clip.y);
  const width = Math.min(rect.x + rect.width, clip.x + clip.width) - x;
  const height = Math.min(rect.y + rect.height, clip.y + clip.height) - y;
  // A level line has no height, and still shows.
  if (width < Math.min(rect.width, 1) || height < Math.min(rect.height, 1)) return null;
  return { x, y, width, height };
}

/** The part of an element that shows, or the whole of it when the server does not say. */
export const visibleBox = (box: PageBox): PreviewAnnotationRect =>
  (box.clip && visiblePart(box, box.clip)) ?? box;

/**
 * What still shows of a mark once a pane or frame has scrolled; null when nothing does. `cut` is
 * the part of the page a drawing has to stay inside, null for one drawn across that edge.
 */
export function shownMark(
  state: PageMarksState,
  mark: PageMark,
  now: Boxes = state.boxes,
): { readonly rect: PreviewAnnotationRect; readonly cut: PreviewAnnotationRect | null } | null {
  const rect = markRect(state, mark, now);
  const clip = now[mark.id]?.clip;
  const from = state.origins[mark.id]?.clip;
  const drawnOn = mark.element ? mark.element.box : mark.mark.bounds;
  const first = from && visiblePart(drawnOn, from);
  // A mark that began outside its element's pane does not come and go with it.
  if (!clip || !first) return { rect, cut: null };
  const visible = visiblePart(rect, clip);
  if (!visible) return null;
  if (mark.element) return { rect: visible, cut: null };
  const whole = first.width > drawnOn.width - 1 && first.height > drawnOn.height - 1;
  return { rect, cut: whole ? clip : null };
}

export const elementLabel = (element: HoveredElement) =>
  `${element.tag}${element.id ? `#${element.id}` : ""}${
    element.classes ? `.${element.classes.split(" ").join(".")}` : ""
  }`;

/**
 * The marks on a streamed page. The page itself never sees one: each hangs on the element it
 * started on, and the page is asked where those elements are, so marks move when it scrolls.
 */
export function createPageMarks() {
  // One page view after another can show the page, each with a link of its own.
  let link = createBrowserAnnotationLink();
  let state: PageMarksState = {
    marks: [],
    canUndo: false,
    canRedo: false,
    hovered: null,
    supported: false,
    viewport: null,
    origins: {},
    boxes: {},
  };
  let past: ReadonlyArray<MarkList> = [];
  let future: ReadonlyArray<MarkList> = [];
  let events: PageMarksEvents | null = null;
  let pageDocument: string | null = null;
  let pageUrl: string | null = null;
  // Every anchor asked for, also of marks still being drawn or undone.
  const anchors = new Set<string>();
  // Marks on another site's frame, which can scroll without anyone here knowing how far.
  const closedFrames = new Set<string>();
  let hoverPoint: PreviewAnnotationPoint | null = null;
  let hoverBusy = false;
  let followBusy = false;
  let followAgain = false;
  const listeners = new Set<() => void>();

  const update = (next: Partial<PageMarksState>) => {
    state = { ...state, ...next, canUndo: past.length > 0, canRedo: future.length > 0 };
    for (const listener of listeners) listener();
  };

  const clearAll = (reason: MarksClearedReason, keptId: string | null = null) => {
    const marks = state.marks.filter((mark) => mark.id === keptId);
    const hadMarks = state.marks.length > marks.length;
    pageDocument = null;
    anchors.clear();
    closedFrames.clear();
    if (keptId !== null) anchors.add(keptId);
    past = marks.length > 0 ? [[]] : [];
    future = [];
    update({ marks, origins: {}, boxes: {}, hovered: null });
    events?.onCleared(reason, hadMarks, keptId);
  };

  // A reload can look the same and send no frame, so the first mark on it can be what tells.
  const answeredFrom = (document: string, id: string) => {
    if (!document || !anchors.has(id)) return;
    if (pageDocument !== null && pageDocument !== document) clearAll("page-changed", id);
    pageDocument = document;
  };

  const drop = (gone: (mark: PageMark) => boolean, reason: MarksClearedReason) => {
    if (![state.marks, ...past, ...future].some((list) => list.some(gone))) return;
    const shown = state.marks.some(gone);
    const keep = (list: MarkList) => list.filter((mark) => !gone(mark));
    past = past.map(keep);
    future = future.map(keep);
    update({ marks: keep(state.marks) });
    if (shown) events?.onCleared(reason, true, null);
  };

  const hangAt = (id: string, box: PageBox | null) => {
    if (!box || !anchors.has(id)) return;
    update({
      origins: { ...state.origins, [id]: box },
      boxes: { ...state.boxes, [id]: box },
    });
  };

  const add = (mark: PageMark) => {
    past = [...past, state.marks];
    future = [];
    update({ marks: [...state.marks, mark] });
  };

  const hover = async () => {
    if (hoverBusy) return;
    hoverBusy = true;
    let asked: PreviewAnnotationPoint | null = null;
    while (events && hoverPoint && hoverPoint !== asked) {
      asked = hoverPoint;
      const answer = await link.ask({ what: "hover", ...asked });
      if (events && hoverPoint) update({ hovered: readHoveredElement(answer) });
    }
    hoverBusy = false;
  };

  const placePage = (page: InspectedPage, placed: ReadonlyArray<string>) => {
    // A new document knows none of the anchors set in the one before it.
    const replaced = placed.some((id) => !(id in page.boxes) && anchors.has(id));
    if (replaced || (pageDocument ?? page.document) !== page.document)
      return clearAll("page-changed");
    pageDocument = page.document;
    const boxes = { ...state.boxes, ...page.boxes };
    if (JSON.stringify(boxes) !== JSON.stringify(state.boxes)) update({ boxes });
    // A mark that never found an element stays where it was drawn.
    drop((mark) => Boolean(state.origins[mark.id]) && page.boxes[mark.id] === null, "element-gone");
  };

  const placedAnchors = () => [...anchors].filter((id) => state.origins[id]);

  const askPage = async () => {
    const asked = [...anchors];
    if (asked.length === 0) return;
    const placed = placedAnchors();
    const page = readInspectedPage(await link.ask({ what: "page", anchors: asked }));
    if (page && events) placePage(page, placed);
  };

  // One round of questions at a time, and a few after the last change, whatever the frame rate.
  const follow = async () => {
    followAgain = true;
    if (followBusy) return;
    followBusy = true;
    for (let left = 0; (followAgain || left > 0) && events;) {
      left = followAgain ? ASKS_AFTER_LAST_FRAME : left - 1;
      followAgain = false;
      await Promise.all([askPage(), hover()]);
      await new Promise((resolve) => setTimeout(resolve, FOLLOW_INTERVAL_MS));
    }
    followBusy = false;
  };

  const streamChanged = () => {
    if (!events) return;
    // A page view that starts over learns this again, and the server is still the same one.
    const supported = state.supported || link.supported();
    if (supported !== state.supported) update({ supported });
    const viewport = link.viewport();
    const { viewport: known } = state;
    if (viewport && (viewport.width !== known?.width || viewport.height !== known.height)) {
      update({ viewport });
      if (known) return clearAll("page-resized");
    }
    const url = events.pageUrl();
    const moved = pageUrl !== null && pageUrl !== url;
    pageUrl = url;
    // An older server cannot say which document its answers are about.
    if (moved && !supported) clearAll("page-changed");
    void follow();
  };

  return {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Follows the page until the returned function is called, and can start again after that. */
    start: (through: BrowserAnnotationLink, next: PageMarksEvents) => {
      link = through;
      events = next;
      const stop = link.subscribe(streamChanged);
      // The page may have gone on without anyone here to see it.
      streamChanged();
      return () => {
        events = null;
        hoverPoint = null;
        if (state.hovered) update({ hovered: null });
        stop();
      };
    },
    add,
    /** Ties a mark that is being made to what the page shows under its first point. */
    hang: (id: string, { x, y }: PreviewAnnotationPoint) => {
      anchors.add(id);
      void link.ask({ what: "anchor", anchor: id, x, y }).then((answer) => {
        answeredFrom(readAnswerDocument(answer), id);
        if (answer?.closed === true) closedFrames.add(id);
        hangAt(id, readAnchorBox(answer));
      });
    },
    /** The mark was not made after all. */
    release: (id: string) => {
      anchors.delete(id);
    },
    /** The mark for the element under a point, also when it was picked before. */
    pick: async (
      id: string,
      point: PreviewAnnotationPoint,
    ): Promise<string | "unreadable" | null> => {
      anchors.add(id);
      const answer = await link.ask({ what: "pick", anchor: id, ...point });
      if (!events || !anchors.has(id)) return null;
      const element = readInspectedElement(answer);
      if (element) answeredFrom(readAnswerDocument(answer), id);
      if (!element) {
        anchors.delete(id);
        return "unreadable";
      }
      update({ hovered: null });
      const known = state.marks.find((mark) => mark.element?.selector === element.selector);
      if (known) {
        anchors.delete(id);
        return known.id;
      }
      hangAt(id, element.box);
      add({ id, element });
      return id;
    },
    hoverAt: (point: PreviewAnnotationPoint | null) => {
      hoverPoint = point;
      if (point) void hover();
      else if (state.hovered) update({ hovered: null });
    },
    /** Someone scrolls the page, or a frame in it, with the pointer at this point. */
    scrolledAt: ({ x, y }: PreviewAnnotationPoint) => {
      // An older server cannot say where the page went, so the marks would point elsewhere.
      if (!state.supported) return clearAll("page-scrolled");
      drop(({ id, element }) => {
        const box = !element && closedFrames.has(id) ? state.boxes[id] : null;
        if (!box) return false;
        return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
      }, "frame-scrolled");
    },
    undo: () => {
      const previous = past.at(-1);
      if (!previous) return;
      past = past.slice(0, -1);
      future = [state.marks, ...future];
      update({ marks: previous });
    },
    redo: () => {
      const [next, ...rest] = future;
      if (!next) return;
      past = [...past, state.marks];
      future = rest;
      update({ marks: next });
    },
    remove: (id: string) => {
      past = [...past, state.marks];
      future = [];
      update({ marks: state.marks.filter((mark) => mark.id !== id) });
    },
    clear: () => {
      if (state.marks.length === 0) return;
      past = [...past, state.marks];
      future = [];
      update({ marks: [] });
    },
    /**
     * The page as it is now with the marks on it, and the marks as they are in that picture.
     * `shown` stands in for a page that gives no picture of its own.
     */
    takePicture: async (shown: HTMLCanvasElement | null) => {
      const placed = placedAnchors();
      const answer = await link.ask({ what: "picture", anchors: [...anchors] });
      const page = readInspectedPage(answer);
      // Marks from the page before this one have no place in its picture.
      if (page) placePage(page, placed);
      const { marks } = state;
      const boxes = page?.boxes ?? state.boxes;
      const described = marks.flatMap((mark) => describeMark(state, mark, boxes));
      const encoded = answer?.picture;
      const load = async () => {
        const source = page && typeof encoded === "string" ? jpegBlob(encoded) : shown;
        return source && createImageBitmap(source);
      };
      const bitmap = await load().catch(() => null);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!bitmap || !context) return { marks: described, picture: null };
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const scale = canvas.width / (page?.width ?? state.viewport?.width ?? canvas.width);
      context.scale(scale, scale);
      let number = 0;
      for (const mark of marks) {
        const shown = shownMark(state, mark, boxes);
        if (mark.element) number += 1;
        if (!shown) continue;
        context.save();
        if (mark.element) paintElement(context, shown.rect, number);
        else {
          const { cut } = shown;
          if (cut) {
            context.beginPath();
            context.rect(cut.x, cut.y, cut.width, cut.height);
            context.clip();
          }
          const offset = markOffset(state, mark.id, boxes);
          context.translate(offset.x, offset.y);
          paintMark(context, mark.mark);
        }
        context.restore();
      }
      return { marks: described, picture: { canvas, scale } };
    },
  };
}

export type PageMarks = ReturnType<typeof createPageMarks>;

const jpegBlob = (base64: string) =>
  new Blob([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))], {
    type: "image/jpeg",
  });

function paintElement(
  context: CanvasRenderingContext2D,
  rect: PreviewAnnotationRect,
  number: number,
) {
  context.strokeStyle = ELEMENT_COLOR;
  context.lineWidth = 2;
  context.strokeRect(rect.x, rect.y, rect.width, rect.height);
  const badge = { x: Math.max(rect.x, 0), y: Math.max(rect.y, 0) };
  context.fillStyle = ELEMENT_COLOR;
  context.fillRect(badge.x, badge.y, 20, 20);
  context.fillStyle = "#ffffff";
  context.font = "600 13px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(String(number), badge.x + 10, badge.y + 11);
}

/** Words go along from anywhere. A drawing the picture does not show would say nothing. */
function describeMark(
  state: PageMarksState,
  mark: PageMark,
  boxes: Boxes,
): ReadonlyArray<BrowserAnnotationMark> {
  const { id } = mark;
  const { x, y, width: wide, height } = markRect(state, mark, boxes);
  const rect = { x, y, width: wide, height };
  const outOfView = shownMark(state, mark, boxes) === null;
  if (mark.element) return [{ kind: "element", id, element: mark.element, rect, outOfView }];
  const drawn = mark.mark;
  if (drawn.kind === "text") return [{ kind: "note", id, text: drawn.text }];
  if (outOfView) return [];
  if (drawn.kind === "box") return [{ kind: "box", id, rect }];
  const { color, width, points } = drawn;
  return [{ kind: "stroke", id, color, width, points, bounds: rect }];
}
