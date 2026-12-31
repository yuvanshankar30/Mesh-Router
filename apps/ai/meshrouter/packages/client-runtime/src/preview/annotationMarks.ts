import type { PreviewAnnotationPoint, PreviewAnnotationRect } from "@meshrouter/contracts/ipc";

import { textDirection } from "@meshrouter/shared/textDirection";

import { addStrokePoint, openStrokePath, startStroke, strokeBounds } from "./annotationStroke.ts";

export interface DrawnStroke {
  readonly kind: "draw" | "arrow" | "box";
  readonly color: string;
  readonly width: number;
  readonly path: string;
  readonly points: ReadonlyArray<PreviewAnnotationPoint>;
  readonly bounds: PreviewAnnotationRect;
}

export interface TextLabel extends PreviewAnnotationPoint {
  readonly kind: "text";
  readonly color: string;
  readonly outline: string;
  readonly size: number;
  readonly text: string;
  readonly bounds: PreviewAnnotationRect;
}

export type AnnotationMark = DrawnStroke | TextLabel;

export interface LabelDraft {
  readonly anchor: PreviewAnnotationPoint;
  readonly size: number;
  readonly color: string;
  readonly outline: string;
  readonly input: string;
  readonly mark: TextLabel | null;
}

const SVG_NS = "http://www.w3.org/2000/svg";
// The browser panel's Draw tool paints 4 CSS pixels wide in its theme's primary color.
export const STROKE_SCREEN_WIDTH = 4;
export const LABEL_SCREEN_SIZE = 20;
export const LABEL_FONT_FAMILY = "system-ui, sans-serif";
export const LABEL_FONT_WEIGHT = 600;

/** The colors every client offers; web puts its theme's own color before them. */
export const MARK_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#ffffff", "#000000"] as const;

/** The outline that keeps a note readable on any page. */
export const labelOutline = (color: string) =>
  color === "#000000" ? "rgba(255,255,255,0.85)" : "rgba(0,0,0,0.6)";

function arrowPath(
  from: PreviewAnnotationPoint,
  to: PreviewAnnotationPoint,
  width: number,
  image: { width: number; height: number },
) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const fraction = Math.min(
    1,
    dx === 0 ? 1 : ((dx > 0 ? image.width : 0) - from.x) / dx,
    dy === 0 ? 1 : ((dy > 0 ? image.height : 0) - from.y) / dy,
  );
  const length = Math.hypot(dx, dy) * fraction;
  if (length < width) return null;
  const tip = { x: from.x + dx * fraction, y: from.y + dy * fraction };
  const angle = Math.atan2(dy, dx);
  const head = Math.min(width * 4.5, length * 0.65);
  const headPoint = (angle: number) => ({
    x: tip.x - head * Math.cos(angle),
    y: tip.y - head * Math.sin(angle),
  });
  const left = headPoint(angle - Math.PI / 7);
  const right = headPoint(angle + Math.PI / 7);
  return `M ${from.x} ${from.y} L ${tip.x} ${tip.y} M ${left.x} ${left.y} L ${tip.x} ${tip.y} L ${right.x} ${right.y}`;
}

function labelFont(size: number) {
  return `${LABEL_FONT_WEIGHT} ${size}px ${LABEL_FONT_FAMILY}`;
}

// Labels stay left-aligned at `x`; only the bidi order follows the text.
export function labelDirection(text: string) {
  return textDirection(text) ?? "ltr";
}

export function labelOutlineWidth(size: number) {
  return size / 7;
}

export function positionLabel(
  draft: LabelDraft,
  input: string,
  image: { width: number; height: number },
): TextLabel | null {
  const text = input.trim();
  if (!text) return null;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return null;
  context.font = labelFont(draft.size);
  context.direction = labelDirection(text);
  context.textAlign = "left";
  const unscaled = context.measureText(text);
  const width = unscaled.actualBoundingBoxLeft + unscaled.actualBoundingBoxRight;
  const height = unscaled.actualBoundingBoxAscent + unscaled.actualBoundingBoxDescent;
  const padding = labelOutlineWidth(draft.size) + 2;
  const scale = Math.min(1, image.width / (width + padding), image.height / (height + padding));
  const size = draft.size * scale;
  context.font = labelFont(size);
  const metrics = context.measureText(text);
  const pad = labelOutlineWidth(size) / 2;
  const left = metrics.actualBoundingBoxLeft + pad;
  const right = metrics.actualBoundingBoxRight + pad;
  const top = metrics.actualBoundingBoxAscent + pad;
  const bottom = metrics.actualBoundingBoxDescent + pad;
  const x = Math.max(left, Math.min(draft.anchor.x, image.width - right));
  const y = Math.max(top, Math.min(draft.anchor.y + top, image.height - bottom));
  return {
    kind: "text",
    x,
    y,
    text,
    size,
    color: draft.color,
    outline: draft.outline,
    bounds: { x: x - left, y: y - top, width: left + right, height: top + bottom },
  };
}

function boxPath(from: PreviewAnnotationPoint, to: PreviewAnnotationPoint, width: number) {
  if (Math.hypot(to.x - from.x, to.y - from.y) < width) return null;
  return `M ${from.x} ${from.y} H ${to.x} V ${to.y} H ${from.x} Z`;
}

/** Paints one stroke straight into the SVG on pointer input, so drawing never re-renders an app. */
export function startLiveStroke(
  layer: SVGGElement,
  input: {
    readonly kind: DrawnStroke["kind"];
    readonly from: PreviewAnnotationPoint;
    readonly color: string;
    readonly width: number;
    readonly image: { readonly width: number; readonly height: number };
  },
) {
  const { kind, from, color, width, image } = input;
  const geometry = startStroke(from);
  const closedPaths: string[] = [];
  const group = document.createElementNS(SVG_NS, "g");
  group.setAttribute("stroke", color);
  group.setAttribute("stroke-width", String(width));
  let path = group.appendChild(document.createElementNS(SVG_NS, "path"));
  layer.appendChild(group);
  const shapeTo = (to: PreviewAnnotationPoint) =>
    kind === "arrow" ? arrowPath(from, to, width, image) : boxPath(from, to, width);
  return {
    move: (to: PreviewAnnotationPoint) => {
      if (kind !== "draw") {
        path.setAttribute("d", shapeTo(to) ?? "");
        return;
      }
      const closedPath = addStrokePoint(geometry, to);
      if (closedPath) {
        path.setAttribute("d", closedPath);
        closedPaths.push(closedPath);
        path = group.appendChild(document.createElementNS(SVG_NS, "path"));
      }
      path.setAttribute("d", openStrokePath(geometry));
    },
    /** Without an end point the press was cancelled, which only a freehand stroke survives. */
    finish: (to: PreviewAnnotationPoint | null): DrawnStroke | null => {
      group.remove();
      if (kind === "draw") {
        if (geometry.points.length < 2) return null;
        const drawn = [...closedPaths, openStrokePath(geometry)].join(" ");
        const { points } = geometry;
        return { kind, color, width, path: drawn, points, bounds: strokeBounds(geometry, width) };
      }
      const drawn = to && shapeTo(to);
      if (!to || !drawn) return null;
      return {
        kind,
        color,
        width,
        path: drawn,
        points: [from, to],
        bounds: {
          x: Math.min(from.x, to.x),
          y: Math.min(from.y, to.y),
          width: Math.abs(to.x - from.x),
          height: Math.abs(to.y - from.y),
        },
      };
    },
  };
}

/** The canvas is already scaled to the marks' own units. */
export function paintMark(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  mark: AnnotationMark,
) {
  context.lineCap = "round";
  context.lineJoin = "round";
  if (mark.kind === "text") {
    context.font = labelFont(mark.size);
    context.direction = labelDirection(mark.text);
    context.textAlign = "left";
    context.lineWidth = labelOutlineWidth(mark.size);
    context.strokeStyle = mark.outline;
    context.fillStyle = mark.color;
    context.strokeText(mark.text, mark.x, mark.y);
    context.fillText(mark.text, mark.x, mark.y);
    return;
  }
  context.strokeStyle = mark.color;
  context.lineWidth = mark.width;
  context.stroke(new Path2D(mark.path));
}
