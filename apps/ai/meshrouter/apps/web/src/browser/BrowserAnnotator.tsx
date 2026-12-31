import {
  LABEL_SCREEN_SIZE,
  type LabelDraft,
  positionLabel,
  startLiveStroke,
  STROKE_SCREEN_WIDTH,
} from "@meshrouter/client-runtime/preview/annotation-marks";
import {
  type BrowserAnnotationLink,
  browserAnnotationPayload,
} from "@meshrouter/client-runtime/preview/browser-annotation";
import {
  ELEMENT_COLOR,
  elementLabel,
  markOffset,
  type MarksClearedReason,
  type PageMarks,
  shownMark,
  visibleBox,
} from "@meshrouter/client-runtime/preview/page-marks";
import type {
  PreviewAnnotationPayload,
  PreviewAnnotationPoint,
  PreviewAnnotationRect,
} from "@meshrouter/contracts/ipc";
import { resolveEventKeys } from "@meshrouter/shared/keybindingMatching";
import { useGT } from "gt-react";
import {
  ImageIcon,
  MousePointerClickIcon,
  MoveUpRightIcon,
  PencilIcon,
  Redo2Icon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { AnnotationTextLabel, StrokeColorPicker } from "~/components/chat/AnnotationMarkParts";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { labelColors, resolveColor, STROKE_COLORS } from "~/lib/annotationColors";
import { encodeCanvas, readFileAsDataUrl } from "~/lib/imageCompression";
import { observeResize } from "~/lib/observeResize";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { isPressMove } from "~/lib/pressPointer";
import { cn, isMacPlatform, randomUUID } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { InspectedElementCard } from "./InspectedElementCard";

type Tool = "inspect" | "draw" | "box" | "arrow" | "text";

export interface BrowserAnnotatorEvents {
  /** Kept by the caller, so marks outlive this view of the page. */
  readonly pageMarks: PageMarks;
  readonly pageUrl: string;
  readonly pageTitle: string | null;
  /** `image` is null when the page gave no picture; the marks still go along as text. */
  readonly onAttach: (annotation: PreviewAnnotationPayload, image: File | null) => void;
  readonly onClose: () => void;
}

interface Props extends BrowserAnnotatorEvents {
  readonly link: BrowserAnnotationLink;
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  /** Keeps the page's size while marks sit on it. */
  readonly onHoldPageSize: (held: boolean) => void;
  readonly onPan: (clientX: number, clientY: number, deltaX: number, deltaY: number) => void;
}

interface Stage {
  /** The streamed picture's whole area, relative to the browser surface. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const TAP_SLOP_PX = 8;
const BADGE_SIZE = 20;
const MIN_BADGE_HIT = 24;
const DEFAULT_COLOR = STROKE_COLORS[1]!;

function readStage(canvas: HTMLCanvasElement | null): Stage | null {
  const root = canvas?.closest("[data-server-browser-surface]");
  if (!canvas || !root) return null;
  const area = canvas.getBoundingClientRect();
  const origin = root.getBoundingClientRect();
  if (area.width < 1 || area.height < 1) return null;
  return {
    left: area.left - origin.left,
    top: area.top - origin.top,
    width: area.width,
    height: area.height,
  };
}

function ToolButton({
  label,
  children,
  ...props
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={<Button variant="ghost" size="icon-xs" type="button" aria-label={label} {...props} />}
      label={label}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

/**
 * Marks up a streamed page. The page itself never sees a mark: they are drawn over its picture, and
 * each one hangs on the element it started on, so it moves when the page or a pane inside scrolls.
 */
export function BrowserAnnotator({
  link,
  pageMarks,
  canvasRef,
  pageUrl,
  pageTitle,
  onAttach,
  onClose,
  onHoldPageSize,
  onPan,
}: Props) {
  const gt = useGT();
  const ownerDocument = useOwnerWindow().document;
  const state = useSyncExternalStore(pageMarks.subscribe, pageMarks.state);
  const { marks, hovered, viewport } = state;
  const supported = state.supported || link.supported();
  const [tool, setTool] = useState<Tool>(supported ? "inspect" : "draw");
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<(LabelDraft & { readonly id: string }) | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [busy, setBusy] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const pageLayerRef = useRef<SVGSVGElement>(null);
  const liveLayerRef = useRef<SVGGElement>(null);
  const strokeRef = useRef<{
    readonly id: string;
    readonly pointerId: number;
    readonly pointerType: string;
    readonly stroke: ReturnType<typeof startLiveStroke>;
  } | null>(null);
  const touchRef = useRef<{ pointerId: number; x: number; y: number; panning: boolean } | null>(
    null,
  );
  const aliveRef = useRef(true);

  const size = viewport ?? { width: 1, height: 1 };
  const fit = stage ? Math.min(stage.width / size.width, stage.height / size.height) : 1;
  const page = {
    left: stage ? (stage.width - size.width * fit) / 2 : 0,
    top: stage ? (stage.height - size.height * fit) / 2 : 0,
  };
  // Numbered with the ones a pane has scrolled past, so a number stays with its element.
  const elements = marks
    .filter((mark) => mark.element !== undefined)
    .map((mark, index) => ({
      id: mark.id,
      element: mark.element,
      number: index + 1,
      shown: shownMark(state, mark),
    }));
  const hasMarks = marks.length > 0;
  const selected = elements.find((mark) => mark.id === selectedId) ?? null;

  const scrolledAt = (event: MouseEvent) => {
    const { target } = event;
    if (isElementOfAnyWindow(target) && target.closest("[data-browser-element-card]")) return;
    const area = pageLayerRef.current?.getBoundingClientRect();
    if (!area) return;
    pageMarks.scrolledAt({
      x: (event.clientX - area.left) / fit,
      y: (event.clientY - area.top) / fit,
    });
  };

  const onCleared = useEffectEvent(
    (reason: MarksClearedReason, hadMarks: boolean, keptId: string | null) => {
      const lostDraft = draft !== null && draft.id !== keptId;
      const title = {
        "page-changed": gt`The page changed, so its marks were cleared.`,
        "page-resized": gt`The page size changed, so its marks were cleared.`,
        "page-scrolled": gt`The page scrolled, so its marks were cleared.`,
        "frame-scrolled": gt`Marks on a part of the page from another site were cleared, because it scrolled.`,
        "element-gone": gt`A mark was removed because its element left the page.`,
      }[reason];
      if (hadMarks || lostDraft) toastManager.add({ type: "info", title });
      if (reason === "frame-scrolled" || reason === "element-gone") return;
      if (strokeRef.current && strokeRef.current.id !== keptId) {
        strokeRef.current.stroke.finish(null);
        strokeRef.current = null;
      }
      if (lostDraft) setDraft(null);
      setSelectedId(null);
    },
  );
  const keepDraft = useEffectEvent(() => {
    if (draft?.mark) pageMarks.add({ id: draft.id, mark: draft.mark });
  });
  const currentPageUrl = useEffectEvent(() => pageUrl);

  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- follows the streamed page and the canvas's place while the tools are open
  useEffect(() => {
    aliveRef.current = true;
    const canvas = canvasRef.current;
    const measure = () => setStage(readStage(canvas));
    const stopObserving = canvas ? observeResize(canvas, measure) : undefined;
    const stopFollowing = pageMarks.start(link, {
      pageUrl: () => currentPageUrl(),
      onCleared: (reason, hadMarks, keptId) => onCleared(reason, hadMarks, keptId),
    });
    measure();
    barRef.current?.focus({ preventScroll: true });
    return () => {
      aliveRef.current = false;
      keepDraft();
      stopObserving?.();
      stopFollowing();
    };
  }, [canvasRef, link, pageMarks]);

  const holding = hasMarks || draft !== null;
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- tells the stream to keep the page's size while marks sit on it
  useEffect(() => {
    if (!holding) return;
    onHoldPageSize(true);
    return () => onHoldPageSize(false);
  }, [holding, onHoldPageSize]);

  const finishDraft = () => {
    if (!draft) return;
    setDraft(null);
    if (draft.mark) pageMarks.add({ id: draft.id, mark: draft.mark });
  };
  const undo = () => (draft ? setDraft(null) : pageMarks.undo());
  const redo = () => {
    if (!draft) pageMarks.redo();
  };

  const selectTool = (next: Tool) => {
    finishDraft();
    setTool(next);
    pageMarks.hoverAt(null);
    setSelectedId(null);
  };

  const handleKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const { target } = event;
    if (!isElementOfAnyWindow(target)) return;
    const surface = barRef.current?.closest("[data-server-browser-surface]");
    if (target !== ownerDocument.body && !surface?.contains(target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (draft) {
        setDraft(null);
        barRef.current?.focus({ preventScroll: true });
      } else if (selectedId !== null) {
        setSelectedId(null);
        barRef.current?.focus({ preventScroll: true });
      } else onClose();
      return;
    }
    if (target.tagName === "INPUT") return;
    const mod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (!mod || event.altKey || !resolveEventKeys(event).has("z")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) redo();
    else undo();
  });
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- listens for Escape and undo while the browser or nothing has focus
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => handleKey(event);
    ownerDocument.addEventListener("keydown", onKeyDown, true);
    return () => ownerDocument.removeEventListener("keydown", onKeyDown, true);
  }, [ownerDocument]);

  const toPage = (event: MouseEvent<SVGSVGElement>): PreviewAnnotationPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(((event.clientX - rect.left) / fit) * 10) / 10,
      y: Math.round(((event.clientY - rect.top) / fit) * 10) / 10,
    };
  };

  const pick = async (point: PreviewAnnotationPoint) => {
    const picked = await pageMarks.pick(randomUUID(), point);
    if (picked === "unreadable") {
      toastManager.add({
        type: "error",
        title: gt`Could not read that part of the page. Try again.`,
      });
    } else if (picked) setSelectedId(picked);
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || busy || strokeRef.current) return;
    if (tool === "text") return;
    event.preventDefault();
    barRef.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "inspect") {
      const { pointerId, clientX: x, clientY: y } = event;
      touchRef.current = { pointerId, x, y, panning: false };
      return;
    }
    const layer = liveLayerRef.current;
    if (!layer) return;
    const from = toPage(event);
    const id = randomUUID();
    pageMarks.hang(id, from);
    strokeRef.current = {
      id,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      stroke: startLiveStroke(layer, {
        kind: tool,
        from,
        color: resolveColor(color),
        width: STROKE_SCREEN_WIDTH / fit,
        image: size,
      }),
    };
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const active = strokeRef.current;
    if (active) {
      if (isPressMove(active, event)) active.stroke.move(toPage(event));
      return;
    }
    if (tool !== "inspect" || busy) return;
    const press = touchRef.current;
    if (event.pointerType === "touch") {
      if (press?.pointerId !== event.pointerId) return;
      const deltaX = press.x - event.clientX;
      const deltaY = press.y - event.clientY;
      if (!press.panning && Math.hypot(deltaX, deltaY) < TAP_SLOP_PX) return;
      touchRef.current = { ...press, x: event.clientX, y: event.clientY, panning: true };
      scrolledAt(event);
      onPan(event.clientX, event.clientY, deltaX, deltaY);
      return;
    }
    pageMarks.hoverAt(toPage(event));
  };

  const onPointerEnd = (event: PointerEvent<SVGSVGElement>) => {
    const released = event.type === "pointerup";
    const active = strokeRef.current;
    if (active) {
      if (active.pointerId !== event.pointerId) return;
      strokeRef.current = null;
      const mark = active.stroke.finish(released ? toPage(event) : null);
      if (mark) pageMarks.add({ id: active.id, mark });
      else pageMarks.release(active.id);
      return;
    }
    const press = touchRef.current;
    if (press?.pointerId !== event.pointerId) return;
    touchRef.current = null;
    const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y) >= TAP_SLOP_PX;
    if (released && !press.panning && !moved) void pick(toPage(event));
  };

  // A click, not a press: phones raise the keyboard only for a finished tap.
  const onClick = (event: MouseEvent<SVGSVGElement>) => {
    if (tool !== "text" || busy) return;
    finishDraft();
    const anchor = toPage(event);
    const id = randomUUID();
    pageMarks.hang(id, anchor);
    setDraft({
      id,
      anchor,
      ...labelColors(color),
      size: LABEL_SCREEN_SIZE / fit,
      input: "",
      mark: null,
    });
  };

  const takePicture = async (mimeType: string) => {
    const taken = await pageMarks.takePicture(canvasRef.current);
    const { picture } = taken;
    const blob =
      picture && (await encodeCanvas(picture.canvas, "srgb", 0.9, mimeType).catch(() => null));
    return { marks: taken.marks, picture: blob && { ...picture, blob } };
  };

  const attach = async () => {
    if (busy) return;
    finishDraft();
    setBusy(true);
    const { marks: pictured, picture } = await takePicture("image/jpeg");
    if (!aliveRef.current) return;
    const id = randomUUID();
    const file = picture
      ? new File([picture.blob], `preview-annotation-${id}.jpg`, { type: "image/jpeg" })
      : null;
    const annotation = browserAnnotationPayload({
      id,
      createdAt: new Date().toISOString(),
      pageUrl,
      pageTitle,
      marks: pictured,
      screenshot:
        file && picture
          ? {
              dataUrl: await readFileAsDataUrl(file),
              width: picture.canvas.width,
              height: picture.canvas.height,
              cropRect: {
                x: 0,
                y: 0,
                width: picture.canvas.width / picture.scale,
                height: picture.canvas.height / picture.scale,
              },
            }
          : null,
    });
    onAttach(annotation, file);
    onClose();
  };

  const copyPicture = () => {
    finishDraft();
    const failed = () =>
      toastManager.add({ type: "error", title: gt`Could not copy the picture.` });
    const clipboard = ownerDocument.defaultView?.navigator.clipboard;
    // Browsers offer no picture clipboard over plain http.
    if (!clipboard?.write || typeof ClipboardItem === "undefined") return failed();
    setBusy(true);
    const image = takePicture("image/png").then(({ picture }) => {
      if (!picture) throw new Error("The page gave no picture.");
      return picture.blob;
    });
    // Safari allows the write only while the click is fresh, so it gets the promise.
    void clipboard
      .write([new ClipboardItem({ "image/png": image })])
      .then(() => toastManager.add({ type: "success", title: gt`Picture copied` }), failed)
      .finally(() => setBusy(false));
  };

  const toStage = (rect: PreviewAnnotationRect) => ({
    left: page.left + rect.x * fit,
    top: page.top + rect.y * fit,
    width: rect.width * fit,
    height: rect.height * fit,
  });
  const hoverRect = hovered && !busy ? toStage(visibleBox(hovered.box)) : null;

  return (
    <>
      <div
        ref={barRef}
        tabIndex={-1}
        // A used-up Undo or a closed card gives its focus to the bar, so Esc and undo go on working.
        data-workspace-focus-default
        role="toolbar"
        aria-label={gt`Annotation tools`}
        className="relative z-20 flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-background px-2 py-1 outline-none"
      >
        <ToggleGroup
          variant="default"
          size="xs"
          aria-label={gt`Annotation tool`}
          value={[tool]}
          onValueChange={(values) => {
            const next = values[0];
            if (next) selectTool(next as Tool);
          }}
        >
          {supported ? (
            <SharedTooltipTrigger
              render={<ToggleGroupItem value="inspect" aria-label={gt`Inspect element`} />}
              label={gt`Inspect element`}
            >
              <MousePointerClickIcon />
            </SharedTooltipTrigger>
          ) : null}
          <SharedTooltipTrigger
            render={
              <ToggleGroupItem
                value="draw"
                aria-label={gt({ context: "drawing tool, freehand pen" })`Draw`}
              />
            }
            label={gt({ context: "drawing tool, freehand pen" })`Draw`}
          >
            <PencilIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <ToggleGroupItem
                value="box"
                aria-label={gt({ context: "drawing tool, rectangle" })`Box`}
              />
            }
            label={gt({ context: "drawing tool, rectangle" })`Box`}
          >
            <SquareIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={<ToggleGroupItem value="arrow" aria-label={gt`Arrow`} />}
            label={gt`Arrow`}
          >
            <MoveUpRightIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={<ToggleGroupItem value="text" aria-label={gt`Text note`} />}
            label={gt`Text note`}
          >
            <TypeIcon />
          </SharedTooltipTrigger>
        </ToggleGroup>
        {/* Shown with every tool, so the bar and the page under it keep their size. */}
        <StrokeColorPicker
          color={color}
          onChange={(swatch) => {
            setColor(swatch);
            if (tool === "inspect") selectTool("draw");
            const colors = labelColors(swatch);
            setDraft(
              (current) =>
                current && {
                  ...current,
                  ...colors,
                  mark: current.mark && { ...current.mark, ...colors },
                },
            );
          }}
        />
        <div className="flex items-center gap-0.5">
          <ToolButton label={gt`Undo`} onClick={undo} disabled={busy || (!draft && !state.canUndo)}>
            <Undo2Icon />
          </ToolButton>
          <ToolButton label={gt`Redo`} onClick={redo} disabled={busy || !state.canRedo}>
            <Redo2Icon />
          </ToolButton>
          <ToolButton
            label={gt`Clear marks`}
            onClick={() => {
              setDraft(null);
              setSelectedId(null);
              pageMarks.clear();
            }}
            disabled={busy || (!hasMarks && !draft)}
          >
            <Trash2Icon />
          </ToolButton>
          <ToolButton label={gt`Copy picture`} onClick={copyPicture} disabled={busy}>
            <ImageIcon />
          </ToolButton>
        </div>
        <div className="ms-auto flex items-center gap-1">
          <Button size="xs" type="button" onClick={() => void attach()} disabled={busy}>
            {gt`Attach to chat`}
          </Button>
          <ToolButton label={gt`Stop annotating (Esc)`} onClick={onClose}>
            <XIcon />
          </ToolButton>
        </div>
      </div>
      {stage ? (
        <div
          // Over the page's picture, under the page's own dialogs and file chooser.
          className="absolute z-5 overflow-hidden"
          style={stage}
          data-browser-annotation
          onWheel={scrolledAt}
        >
          <svg
            ref={pageLayerRef}
            viewBox={`0 0 ${size.width} ${size.height}`}
            preserveAspectRatio="none"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            role="img"
            aria-label={gt`Marks on the page`}
            className={cn(
              "absolute touch-none overflow-hidden",
              tool === "inspect"
                ? "cursor-default"
                : tool === "text"
                  ? "cursor-text"
                  : "cursor-crosshair",
            )}
            style={toStage({ x: 0, y: 0, ...size })}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onPointerLeave={() => pageMarks.hoverAt(null)}
            onClick={onClick}
          >
            {marks.map((mark) => {
              const shown = shownMark(state, mark);
              if (!shown) return null;
              if (mark.element) {
                return (
                  <rect
                    key={mark.id}
                    {...shown.rect}
                    stroke={ELEMENT_COLOR}
                    strokeWidth={2}
                    fill={mark.id === selectedId ? ELEMENT_COLOR : "none"}
                    fillOpacity={0.12}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              }
              const offset = markOffset(state, mark.id);
              const { cut } = shown;
              const drawing = (
                <g key={mark.id} transform={`translate(${offset.x} ${offset.y})`}>
                  {mark.mark.kind === "text" ? (
                    <AnnotationTextLabel label={mark.mark} />
                  ) : (
                    <path
                      d={mark.mark.path}
                      stroke={mark.mark.color}
                      strokeWidth={mark.mark.width}
                    />
                  )}
                </g>
              );
              // An inner picture cuts what reaches past its edge, as the pane does with its rows.
              return cut ? (
                <svg
                  key={mark.id}
                  {...cut}
                  viewBox={`${cut.x} ${cut.y} ${cut.width} ${cut.height}`}
                >
                  {drawing}
                </svg>
              ) : (
                drawing
              );
            })}
            {draft?.mark ? <AnnotationTextLabel label={draft.mark} /> : null}
            <g ref={liveLayerRef} />
          </svg>
          {hovered && hoverRect ? (
            <div
              className="pointer-events-none absolute border border-primary bg-primary/10"
              style={hoverRect}
              data-browser-hovered
            >
              <span
                dir="ltr"
                className={cn(
                  "absolute start-0 max-w-64 truncate rounded-sm bg-primary px-1 font-mono text-2xs text-primary-foreground",
                  hoverRect.top < 20 ? "top-0" : "bottom-full",
                )}
              >
                {elementLabel(hovered)} {Math.round(hovered.box.width)}×
                {Math.round(hovered.box.height)}
              </span>
            </div>
          ) : null}
          {elements.map(({ id, number, shown }) => {
            if (!shown) return null;
            const at = toStage(shown.rect);
            const badge = BADGE_SIZE * fit;
            const hit = Math.max(badge, MIN_BADGE_HIT);
            return (
              <button
                key={id}
                type="button"
                aria-label={gt`Show element ${{ number }}`}
                aria-pressed={id === selectedId}
                onClick={() => setSelectedId(id === selectedId ? null : id)}
                className="group absolute flex items-start justify-start outline-none"
                style={{ left: at.left, top: at.top, width: hit, height: hit }}
              >
                <span
                  className="flex shrink-0 items-center justify-center rounded-br-md font-semibold text-white group-focus-visible:ring-2 group-focus-visible:ring-white group-focus-visible:ring-inset"
                  style={{
                    width: badge,
                    height: badge,
                    fontSize: badge * 0.6,
                    background: ELEMENT_COLOR,
                  }}
                >
                  {number}
                </span>
              </button>
            );
          })}
          {selected?.element && selected.shown ? (
            <InspectedElementCard
              element={selected.element}
              label={elementLabel(selected.element)}
              at={toStage(selected.shown.rect)}
              stage={stage}
              onRemove={() => {
                setSelectedId(null);
                pageMarks.remove(selected.id);
              }}
              onClose={() => setSelectedId(null)}
            />
          ) : null}
          {draft ? (
            <div
              className="absolute z-10 w-48 rounded-md bg-popover"
              style={{
                left: `clamp(0px, ${page.left + draft.anchor.x * fit}px, calc(100% - 12rem))`,
                top: `clamp(0px, ${page.top + (draft.anchor.y + draft.size * 1.5) * fit}px, calc(100% - 2.25rem))`,
              }}
            >
              <Input
                ref={(input: HTMLInputElement | null) => input?.focus({ preventScroll: true })}
                key={draft.id}
                size="compact"
                aria-label={gt`Text note`}
                placeholder={gt`Text note`}
                dir={textDirection(draft.input)}
                value={draft.input}
                onChange={(event) => {
                  const input = event.target.value;
                  setDraft({ ...draft, input, mark: positionLabel(draft, input, size) });
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  finishDraft();
                  barRef.current?.focus({ preventScroll: true });
                }}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
