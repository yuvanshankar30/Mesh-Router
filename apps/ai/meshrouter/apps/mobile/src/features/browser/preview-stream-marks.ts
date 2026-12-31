import {
  LABEL_FONT_FAMILY,
  LABEL_FONT_WEIGHT,
  LABEL_SCREEN_SIZE,
  labelDirection,
  type LabelDraft,
  labelOutline,
  labelOutlineWidth,
  MARK_COLORS,
  positionLabel,
  startLiveStroke,
  STROKE_SCREEN_WIDTH,
  type TextLabel,
} from "@meshrouter/client-runtime/preview/annotation-marks";
import type {
  BrowserAnnotationLink,
  BrowserAnnotationMark,
} from "@meshrouter/client-runtime/preview/browser-annotation";
import {
  createPageMarks,
  ELEMENT_COLOR,
  elementLabel,
  markOffset,
  type MarksClearedReason,
  shownMark,
} from "@meshrouter/client-runtime/preview/page-marks";
import type { PreviewAnnotationPoint } from "@meshrouter/contracts/ipc";

export type AnnotateTool = "inspect" | "draw" | "box" | "arrow" | "text";

/** What the app's own toolbar asks of the page view. */
export type AnnotateCommand =
  /** Sent again when the page's address changes. `hadMarks`: the app still counts on some. */
  | { readonly do: "start"; readonly pageUrl: string; readonly hadMarks?: boolean }
  | { readonly do: "stop" | "undo" | "redo" | "clear" }
  | { readonly do: "tool"; readonly tool: AnnotateTool }
  | { readonly do: "color"; readonly color: string }
  /** Answers `note`; empty text takes the note back. */
  | { readonly do: "note"; readonly id: string; readonly text: string }
  | { readonly do: "remove"; readonly id: string }
  | { readonly do: "picture"; readonly purpose: "attach" | "copy" };

export interface AnnotateState {
  /** False on a server that cannot tell what is on the page: no Inspect, and marks go on scroll. */
  readonly supported: boolean;
  readonly tool: AnnotateTool;
  readonly color: string;
  readonly hasMarks: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly selected: {
    readonly id: string;
    readonly label: string;
    readonly selector: string;
  } | null;
}

export type AnnotateMessage =
  | ({ readonly type: "marks" } & AnnotateState)
  /** Marks end with the page view they were drawn in, as when another tab shows in between. */
  | { readonly type: "marksCleared"; readonly reason: MarksClearedReason | "view-restarted" }
  /** A note was placed and waits for its text. */
  | { readonly type: "note"; readonly id: string }
  | { readonly type: "unreadable" }
  | {
      readonly type: "marked";
      readonly purpose: "attach" | "copy";
      readonly marks: ReadonlyArray<BrowserAnnotationMark>;
      /** Base64 JPEG; null when the page gave no picture. */
      readonly picture: string | null;
    };

const TAP_SLOP_PX = 8;
const BADGE_SIZE = 20;
const SVG_NS = "http://www.w3.org/2000/svg";
const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";

function svg<Tag extends keyof SVGElementTagNameMap>(
  tag: Tag,
  attributes: Readonly<Record<string, string | number>>,
  text?: string,
): SVGElementTagNameMap[Tag] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

// Not `randomUUID`, which a page on plain http does not have.
const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

function labelNode(label: TextLabel) {
  const direction = labelDirection(label.text);
  return svg(
    "text",
    {
      x: label.x,
      y: label.y,
      fill: label.color,
      stroke: label.outline,
      "stroke-width": labelOutlineWidth(label.size),
      "font-family": LABEL_FONT_FAMILY,
      "font-weight": LABEL_FONT_WEIGHT,
      "font-size": label.size,
      direction,
      "text-anchor": direction === "rtl" ? "end" : "start",
      style: "white-space:pre;paint-order:stroke",
    },
    label.text,
  );
}

/** Marks on the streamed page, drawn over its picture and steered by the app's own toolbar. */
export function createStreamMarks(input: {
  readonly link: BrowserAnnotationLink;
  readonly container: HTMLElement;
  readonly post: (message: AnnotateMessage) => void;
  /** Scrolls the page under a finger. */
  readonly pan: (clientX: number, clientY: number, deltaX: number, deltaY: number) => void;
  /** The page may take the size of the screen again. */
  readonly onRelease: () => void;
}) {
  const { link, container, post } = input;
  let stopMarks: (() => void) | null = null;
  let pageUrl = "";
  let command: ((next: AnnotateCommand) => void) | null = null;
  let holding = false;

  const start = () => {
    const pageMarks = createPageMarks();
    const layer = svg("svg", { class: "marks", fill: "none" });
    layer.setAttribute("stroke-linecap", "round");
    layer.setAttribute("stroke-linejoin", "round");
    const placed = layer.appendChild(svg("g", {}));
    const live = layer.appendChild(svg("g", {}));
    container.append(layer);
    let tool: AnnotateTool = link.supported() ? "inspect" : "draw";
    let color: string = MARK_COLORS[0];
    let selectedId: string | null = null;
    let shown: AnnotateState | null = null;
    let busy = false;
    const notes = new Map<string, LabelDraft>();
    let press: {
      readonly pointerId: number;
      readonly startX: number;
      readonly startY: number;
      x: number;
      y: number;
      panning: boolean;
      readonly drawn: {
        readonly id: string;
        readonly stroke: ReturnType<typeof startLiveStroke>;
      } | null;
    } | null = null;

    const pageSize = () => pageMarks.state().viewport ?? { width: 1, height: 1 };
    /** Screen pixels for one pixel of the page. */
    const fit = () => layer.getScreenCTM()?.a || 1;
    const toPage = (event: PointerEvent): PreviewAnnotationPoint | null => {
      const matrix = layer.getScreenCTM();
      if (!matrix) return null;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      return { x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 };
    };

    const render = () => {
      const state = pageMarks.state();
      const { width, height } = pageSize();
      layer.setAttribute("viewBox", `0 0 ${width} ${height}`);
      const unit = 1 / fit();
      let number = 0;
      let selected: AnnotateState["selected"] = null;
      placed.replaceChildren(
        ...state.marks.flatMap((mark): SVGElement[] => {
          const shown = shownMark(state, mark);
          if (mark.element) {
            number += 1;
            const isSelected = mark.id === selectedId;
            if (isSelected)
              selected = {
                id: mark.id,
                label: elementLabel(mark.element),
                selector: mark.element.selector,
              };
            if (!shown) return [];
            const { rect } = shown;
            const badge = BADGE_SIZE;
            return [
              svg("rect", {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                stroke: ELEMENT_COLOR,
                "stroke-width": 2 * unit,
                fill: isSelected ? ELEMENT_COLOR : "none",
                "fill-opacity": 0.12,
              }),
              svg("rect", {
                x: rect.x,
                y: rect.y,
                width: badge,
                height: badge,
                fill: ELEMENT_COLOR,
              }),
              svg(
                "text",
                {
                  x: rect.x + badge / 2,
                  y: rect.y + badge / 2,
                  fill: "#ffffff",
                  "font-family": LABEL_FONT_FAMILY,
                  "font-weight": LABEL_FONT_WEIGHT,
                  "font-size": badge * 0.6,
                  "text-anchor": "middle",
                  "dominant-baseline": "central",
                },
                String(number),
              ),
            ];
          }
          if (!shown) return [];
          const offset = markOffset(state, mark.id);
          const group = svg("g", { transform: `translate(${offset.x} ${offset.y})` });
          group.append(
            mark.mark.kind === "text"
              ? labelNode(mark.mark)
              : svg("path", {
                  d: mark.mark.path,
                  stroke: mark.mark.color,
                  "stroke-width": mark.mark.width,
                }),
          );
          const { cut } = shown;
          if (!cut) return [group];
          // An inner picture cuts what reaches past its edge, as the pane does with its rows.
          const { x, y, width: wide, height: high } = cut;
          const pane = svg("svg", { x, y, width: wide, height: high });
          pane.setAttribute("viewBox", `${x} ${y} ${wide} ${high}`);
          pane.append(group);
          return [pane];
        }),
      );
      const held = state.marks.length > 0 || notes.size > 0;
      const released = holding && !held;
      holding = held;
      if (released) input.onRelease();
      const next: AnnotateState = {
        supported: state.supported,
        tool,
        color,
        hasMarks: state.marks.length > 0,
        canUndo: state.canUndo,
        canRedo: state.canRedo,
        selected,
      };
      // Marks also move while the page scrolls, which the toolbar does not show.
      if (JSON.stringify(next) === JSON.stringify(shown)) return;
      shown = next;
      post({ type: "marks", ...next });
    };

    const pick = async (point: PreviewAnnotationPoint) => {
      const picked = await pageMarks.pick(randomId(), point);
      if (picked === "unreadable") return post({ type: "unreadable" });
      if (!picked) return;
      selectedId = picked;
      render();
    };

    const placeNote = (anchor: PreviewAnnotationPoint) => {
      const id = randomId();
      pageMarks.hang(id, anchor);
      const size = LABEL_SCREEN_SIZE / fit();
      notes.set(id, { anchor, color, outline: labelOutline(color), size, input: "", mark: null });
      render();
      post({ type: "note", id });
    };

    const takePicture = async (purpose: "attach" | "copy") => {
      const { marks, picture } = await pageMarks.takePicture(container.querySelector("canvas"));
      let encoded: string | null = null;
      try {
        const url = picture?.canvas.toDataURL("image/jpeg", 0.9);
        if (url?.startsWith(JPEG_DATA_URL_PREFIX)) encoded = url.slice(JPEG_DATA_URL_PREFIX.length);
      } catch {
        // The marks still go along as text.
      }
      busy = false;
      if (command) post({ type: "marked", purpose, marks, picture: encoded });
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || busy || press) return;
      event.preventDefault();
      const from = toPage(event);
      if (!from) return;
      layer.setPointerCapture(event.pointerId);
      const { pointerId, clientX: x, clientY: y } = event;
      const drawing = tool === "inspect" || tool === "text" ? null : tool;
      const id = drawing && randomId();
      if (id) pageMarks.hang(id, from);
      press = {
        pointerId,
        startX: x,
        startY: y,
        x,
        y,
        panning: false,
        drawn:
          id && drawing
            ? {
                id,
                stroke: startLiveStroke(live, {
                  kind: drawing,
                  from,
                  color,
                  width: STROKE_SCREEN_WIDTH / fit(),
                  image: pageSize(),
                }),
              }
            : null,
      };
    };
    const onPointerMove = (event: PointerEvent) => {
      if (press?.pointerId !== event.pointerId) return;
      const point = toPage(event);
      if (!point) return;
      if (press.drawn) return press.drawn.stroke.move(point);
      const deltaX = press.x - event.clientX;
      const deltaY = press.y - event.clientY;
      if (!press.panning && Math.hypot(deltaX, deltaY) < TAP_SLOP_PX) return;
      press.panning = true;
      press.x = event.clientX;
      press.y = event.clientY;
      pageMarks.scrolledAt(point);
      input.pan(event.clientX, event.clientY, deltaX, deltaY);
    };
    const onPointerEnd = (event: PointerEvent) => {
      const ended = press;
      if (ended?.pointerId !== event.pointerId) return;
      press = null;
      const point = event.type === "pointerup" ? toPage(event) : null;
      if (ended.drawn) {
        const { id, stroke } = ended.drawn;
        const mark = stroke.finish(point);
        if (mark) pageMarks.add({ id, mark });
        else pageMarks.release(id);
        return;
      }
      // A release can land past the slop with no pointermove before it.
      const moved =
        Math.hypot(event.clientX - ended.startX, event.clientY - ended.startY) >= TAP_SLOP_PX;
      if (!point || ended.panning || moved) return;
      if (tool === "text") placeNote(point);
      else void pick(point);
    };
    layer.addEventListener("pointerdown", onPointerDown);
    layer.addEventListener("pointermove", onPointerMove);
    layer.addEventListener("pointerup", onPointerEnd);
    layer.addEventListener("pointercancel", onPointerEnd);

    const unsubscribe = pageMarks.subscribe(render);
    // The outlines and notes keep their size on the screen.
    const observer = new ResizeObserver(render);
    observer.observe(layer);
    const stopFollowing = pageMarks.start(link, {
      pageUrl: () => pageUrl,
      onCleared: (reason, hadMarks, keptId) => {
        const lostNotes = [...notes.keys()].filter((id) => id !== keptId);
        const lost = hadMarks || lostNotes.length > 0;
        if (reason !== "frame-scrolled" && reason !== "element-gone") {
          if (press?.drawn?.id !== keptId || keptId === null) {
            press?.drawn?.stroke.finish(null);
            press = null;
          }
          for (const id of lostNotes) notes.delete(id);
          selectedId = null;
          render();
        }
        if (lost) post({ type: "marksCleared", reason });
      },
    });
    stopMarks = () => {
      stopFollowing();
      unsubscribe();
      observer.disconnect();
      layer.remove();
      stopMarks = command = null;
      if (holding) input.onRelease();
      holding = false;
    };

    command = (next) => {
      if (busy) return;
      switch (next.do) {
        case "undo":
          return pageMarks.undo();
        case "redo":
          return pageMarks.redo();
        case "clear":
          return pageMarks.clear();
        case "remove":
          return pageMarks.remove(next.id);
        case "tool":
          tool = next.tool;
          selectedId = null;
          return render();
        case "color":
          color = next.color;
          if (tool === "inspect") tool = "draw";
          selectedId = null;
          return render();
        case "note": {
          const draft = notes.get(next.id);
          notes.delete(next.id);
          const mark = draft && positionLabel(draft, next.text, pageSize());
          if (mark) return pageMarks.add({ id: next.id, mark });
          pageMarks.release(next.id);
          return render();
        }
        case "picture":
          busy = true;
          return void takePicture(next.purpose);
        default:
      }
    };
    render();
  };

  return {
    /** Marks or a note being written sit on the page, so it has to keep its size. */
    holding: () => holding,
    command: (next: AnnotateCommand) => {
      if (next.do === "stop") return stopMarks?.();
      if (next.do !== "start") return command?.(next);
      pageUrl = next.pageUrl;
      if (stopMarks) return link.changed();
      start();
      if (next.hadMarks) post({ type: "marksCleared", reason: "view-restarted" });
    },
    stop: () => stopMarks?.(),
  };
}
