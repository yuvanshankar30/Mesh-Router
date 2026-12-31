import {
  type AnnotationMark,
  LABEL_SCREEN_SIZE,
  type LabelDraft,
  paintMark,
  positionLabel,
  startLiveStroke,
  STROKE_SCREEN_WIDTH,
} from "@meshrouter/client-runtime/preview/annotation-marks";
import { labelColors, PRIMARY_COLOR, resolveColor } from "~/lib/annotationColors";
import { resolveEventKeys } from "@meshrouter/shared/keybindingMatching";
import { useGT } from "gt-react";
import { EraserIcon, MoveUpRightIcon, PencilIcon, TypeIcon, Undo2Icon } from "lucide-react";
import { use, useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";

import { isContextMenuOpen } from "../../contextMenuFallback";
import { createCanvas, readImageColorSpace } from "../../lib/imageCanvas";
import { encodeCanvas } from "../../lib/imageCompression";
import { isElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";
import { cn, isMacPlatform } from "~/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { useCloseOnBack } from "../ui/open-popups";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { AnnotationTextLabel, StrokeColorPicker } from "./AnnotationMarkParts";
import { ZoomableImageNaturalSize } from "./ZoomableImage";
import { isPressMove } from "~/lib/pressPointer";
import { textDirection } from "~/textDirection";

const TOOL_SHORTCUTS = { d: "draw", e: "erase", a: "arrow", t: "text" } as const;
type AnnotationTool = (typeof TOOL_SHORTCUTS)[keyof typeof TOOL_SHORTCUTS];

/** The stored result of an edit: the new bytes and a URL that shows them. */
export interface EditedImage {
  readonly src: string;
  readonly file: File;
}

export interface ImageAnnotationTarget {
  readonly file: File;
  readonly name: string;
  readonly mimeType: string;
  /** Stores the flattened file; `null` when it could not be stored. */
  readonly save: (file: File) => Promise<EditedImage | null>;
}

export interface ImageAnnotationStatus {
  readonly dirty: boolean;
  readonly saving: boolean;
}

type Mark = AnnotationMark & { readonly id: number };

interface ActiveStroke {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly stroke: ReturnType<typeof startLiveStroke>;
}

function annotatedFileName(name: string, mimeType: string): string {
  if (mimeType !== "image/png") return name;
  const dot = name.lastIndexOf(".");
  return `${dot > 0 ? name.slice(0, dot) : name}.png`;
}

/** Paints the marks over the original pixels; `null` when the browser cannot draw or encode it. */
async function flattenAnnotatedImage(
  target: ImageAnnotationTarget,
  marks: ReadonlyArray<Mark>,
  viewSize: { width: number; height: number },
): Promise<File | null> {
  const bitmap = await createImageBitmap(target.file, { imageOrientation: "from-image" }).catch(
    () => null,
  );
  if (!bitmap) return null;
  try {
    const colorSpace = await readImageColorSpace(target.file);
    const surface = createCanvas(bitmap.width, bitmap.height, colorSpace);
    if (!surface) return null;
    const { context } = surface;
    context.drawImage(bitmap, 0, 0);
    context.scale(bitmap.width / viewSize.width, bitmap.height / viewSize.height);
    for (const mark of marks) paintMark(context, mark);
    const mimeType =
      target.mimeType === "image/jpeg" || target.mimeType === "image/webp"
        ? target.mimeType
        : "image/png";
    const blob = await encodeCanvas(surface.canvas, colorSpace, 0.92, mimeType);
    if (!blob) return null;
    return new File([blob], annotatedFileName(target.name, mimeType), {
      type: mimeType,
      lastModified: Date.now(),
    });
  } finally {
    bitmap.close();
  }
}

/**
 * Draws over an image in place: the surface covers the image exactly and the toolbar floats
 * above it, so nothing around the image moves while editing.
 */
export function ImageAnnotationOverlay({
  target,
  onStatusChange,
  onSaved,
  onExit,
}: {
  readonly target: ImageAnnotationTarget;
  readonly onStatusChange: (status: ImageAnnotationStatus) => void;
  readonly onSaved: (edited: EditedImage) => void;
  /** Leaves edit mode without changing the image. */
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const ownerDocument = useOwnerWindow().document;
  const naturalSize = use(ZoomableImageNaturalSize);
  const [tool, setTool] = useState<AnnotationTool>("draw");
  const [color, setColor] = useState(PRIMARY_COLOR);
  const [marks, setMarks] = useState<ReadonlyArray<Mark>>([]);
  const [history, setHistory] = useState<ReadonlyArray<ReadonlyArray<Mark>>>([]);
  const [labelDraft, setLabelDraft] = useState<LabelDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const liveLayerRef = useRef<SVGGElement>(null);
  const activeStrokeRef = useRef<ActiveStroke | null>(null);
  const nextMarkIdRef = useRef(0);
  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);

  const attachLabelInput = (input: HTMLInputElement | null) => {
    labelInputRef.current = input;
    input?.focus({ preventScroll: true });
  };

  const showMarks = (next: ReadonlyArray<Mark>) => {
    setMarks(next);
    onStatusChange({
      dirty: next.length > 0 || activeStrokeRef.current !== null,
      saving,
    });
  };

  const commit = (next: ReadonlyArray<Mark>) => {
    setHistory((current) => [...current, marks]);
    showMarks(next);
  };

  const finishLabel = () => {
    if (!labelDraft) return marks;
    setLabelDraft(null);
    if (!labelDraft.mark) return marks;
    nextMarkIdRef.current += 1;
    const next = [...marks, { ...labelDraft.mark, id: nextMarkIdRef.current }];
    commit(next);
    return next;
  };

  const cancelLabel = () => {
    setLabelDraft(null);
    onStatusChange({ dirty: marks.length > 0, saving });
  };

  const dismissLabel = () => {
    cancelLabel();
    doneButtonRef.current?.focus({ preventScroll: true });
  };
  useCloseOnBack(labelDraft !== null, dismissLabel);

  const selectTool = (next: AnnotationTool) => {
    finishLabel();
    setTool(next);
  };

  const undo = () => {
    if (labelDraft) {
      cancelLabel();
      return;
    }
    const previous = history.at(-1);
    if (!previous || saving) return;
    setHistory(history.slice(0, -1));
    showMarks(previous);
  };

  const done = async () => {
    if (saving || activeStrokeRef.current) return;
    const next = finishLabel();
    if (next.length === 0) {
      onExit();
      return;
    }
    setSaving(true);
    setFailed(false);
    onStatusChange({ dirty: true, saving: true });
    const file = await flattenAnnotatedImage(target, next, naturalSize).catch(() => null);
    const edited = file ? await target.save(file).catch(() => null) : null;
    if (edited) {
      onSaved(edited);
      return;
    }
    setSaving(false);
    setFailed(true);
    onStatusChange({ dirty: true, saving: false });
  };

  const handleKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && labelDraft && !isContextMenuOpen()) {
      event.preventDefault();
      event.stopPropagation();
      dismissLabel();
      return;
    }
    const targetTag = isElementOfAnyWindow(event.target) ? event.target.tagName : null;
    if (targetTag === "INPUT") return;
    const isMac = isMacPlatform(navigator.platform);
    const mod = isMac ? event.metaKey : event.ctrlKey;
    const otherMod = isMac ? event.ctrlKey : event.metaKey;
    if (mod && !otherMod && !event.altKey && !event.shiftKey && resolveEventKeys(event).has("z")) {
      event.preventDefault();
      undo();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    // Enter on a focused button presses that button instead.
    if (event.key === "Enter" && targetTag !== "BUTTON") {
      event.preventDefault();
      void done();
      return;
    }
    const key = surfaceShortcutKey(event);
    if (key !== null && Object.hasOwn(TOOL_SHORTCUTS, key))
      selectTool(TOOL_SHORTCUTS[key as keyof typeof TOOL_SHORTCUTS]);
  });
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- listens for drawing keys anywhere in the preview and moves focus to Done so Enter saves
  useEffect(() => {
    doneButtonRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: globalThis.KeyboardEvent) => handleKey(event);
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") handleKey(event);
    };
    ownerDocument.addEventListener("keydown", onKeyDown);
    ownerDocument.addEventListener("keydown", onEscape, true);
    return () => {
      ownerDocument.removeEventListener("keydown", onKeyDown);
      ownerDocument.removeEventListener("keydown", onEscape, true);
    };
  }, [ownerDocument]);

  const toViewPoint = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = naturalSize.width / rect.width;
    return {
      x: Math.round((event.clientX - rect.left) * scale * 10) / 10,
      y: Math.round((event.clientY - rect.top) * scale * 10) / 10,
      scale,
    };
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || saving || activeStrokeRef.current) return;
    doneButtonRef.current?.focus({ preventScroll: true });
    event.preventDefault();
    const { x, y, scale } = toViewPoint(event);
    if (tool === "erase") {
      const arrowId =
        event.target instanceof SVGPathElement ? event.target.dataset.arrow : undefined;
      const index = marks.findLastIndex((mark) => {
        if (mark.kind === "arrow") return arrowId === String(mark.id);
        if (arrowId !== undefined) return false;
        const { bounds } = mark;
        return (
          x >= bounds.x &&
          x <= bounds.x + bounds.width &&
          y >= bounds.y &&
          y <= bounds.y + bounds.height
        );
      });
      if (index >= 0) commit(marks.filter((_, candidate) => candidate !== index));
      return;
    }
    if (tool === "text") {
      finishLabel();
      setLabelDraft({
        anchor: { x, y },
        ...labelColors(color),
        size: LABEL_SCREEN_SIZE * scale,
        input: "",
        mark: null,
      });
      labelInputRef.current?.focus({ preventScroll: true });
      return;
    }
    const layer = liveLayerRef.current;
    if (!layer) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    activeStrokeRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      stroke: startLiveStroke(layer, {
        kind: tool,
        from: { x, y },
        color: resolveColor(color),
        width: STROKE_SCREEN_WIDTH * scale,
        image: naturalSize,
      }),
    };
    onStatusChange({ dirty: true, saving });
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const active = activeStrokeRef.current;
    if (!active || !isPressMove(active, event)) return;
    const { x, y } = toViewPoint(event);
    active.stroke.move({ x, y });
  };

  const finishStroke = (event: PointerEvent<SVGSVGElement>) => {
    const active = activeStrokeRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    activeStrokeRef.current = null;
    const { x, y } = toViewPoint(event);
    const mark = active.stroke.finish(event.type === "pointerup" ? { x, y } : null);
    if (!mark) {
      onStatusChange({ dirty: marks.length > 0, saving });
      return;
    }
    nextMarkIdRef.current += 1;
    commit([...marks, { ...mark, id: nextMarkIdRef.current }]);
  };

  return (
    <>
      <svg
        viewBox={`0 0 ${naturalSize.width} ${naturalSize.height}`}
        preserveAspectRatio="none"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-label={gt`Draw on ${{ name: target.name }}`}
        role="img"
        className={cn(
          "absolute inset-0 size-full touch-none rounded-lg",
          tool === "draw" || tool === "arrow"
            ? "cursor-crosshair"
            : tool === "text"
              ? "cursor-text"
              : "cursor-pointer",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) finishStroke(event);
        }}
      >
        {marks.map((mark) =>
          mark.kind === "text" ? (
            <AnnotationTextLabel key={mark.id} label={mark} />
          ) : (
            <path
              key={mark.id}
              data-arrow={mark.kind === "arrow" ? mark.id : undefined}
              d={mark.path}
              stroke={mark.color}
              strokeWidth={mark.width}
            />
          ),
        )}
        {labelDraft?.mark && <AnnotationTextLabel label={labelDraft.mark} />}
        <g ref={liveLayerRef} />
      </svg>
      {labelDraft ? (
        <div
          className="absolute z-10 w-48 rounded-md bg-popover"
          style={{
            left: `clamp(0px, ${(labelDraft.anchor.x / naturalSize.width) * 100}%, calc(100% - 12rem))`,
            top:
              labelDraft.anchor.y > naturalSize.height / 2
                ? `max(0px, calc(${(labelDraft.anchor.y / naturalSize.height) * 100}% - 2.25rem))`
                : `calc(${(labelDraft.anchor.y / naturalSize.height) * 100}% + 1.75rem)`,
          }}
        >
          <Input
            ref={attachLabelInput}
            size="compact"
            aria-label={gt`Text label`}
            placeholder={gt`Text label`}
            dir={textDirection(labelDraft.input)}
            value={labelDraft.input}
            onChange={(event) => {
              const input = event.target.value;
              const mark = positionLabel(labelDraft, input, naturalSize);
              setLabelDraft({ ...labelDraft, input, mark });
              if (Boolean(mark) !== Boolean(labelDraft.mark))
                onStatusChange({ dirty: mark !== null || marks.length > 0, saving });
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== "Enter")
                return;
              event.preventDefault();
              finishLabel();
              doneButtonRef.current?.focus({ preventScroll: true });
            }}
          />
        </div>
      ) : null}
      {/* Floats above the image and takes no layout space, so entering edit mode moves nothing. */}
      <div className="absolute bottom-full left-1/2 z-10 mb-2 flex w-max max-w-[calc(100vw-7rem)] -translate-x-1/2 flex-col items-center gap-1 rounded-lg border border-border bg-popover/95 p-1 text-popover-foreground shadow-lg backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-center gap-1">
          <ToggleGroup
            variant="default"
            size="sm"
            aria-label={gt`Drawing tool`}
            value={[tool]}
            onValueChange={(values) => {
              const next = values[0];
              if (next) selectTool(next as AnnotationTool);
            }}
          >
            <ToggleGroupItem value="draw" aria-label={gt`Draw freehand (D)`}>
              <PencilIcon />
              <span className="max-sm:sr-only">
                {gt({ context: "drawing tool, freehand pen" })`Draw`}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="arrow" aria-label={gt`Draw an arrow (A)`}>
              <MoveUpRightIcon />
              <span className="max-lg:sr-only">{gt`Arrow`}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="text" aria-label={gt`Add a text label (T)`}>
              <TypeIcon />
              <span className="max-lg:sr-only">{gt`Text`}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="erase" aria-label={gt`Erase a stroke (E)`}>
              <EraserIcon />
              <span className="max-sm:sr-only">
                {gt({ context: "drawing tool, removes a stroke" })`Erase`}
              </span>
            </ToggleGroupItem>
          </ToggleGroup>
          <StrokeColorPicker
            color={color}
            onChange={(swatch) => {
              setColor(swatch);
              if (tool === "erase") setTool("draw");
              setLabelDraft((current) => {
                if (!current) return null;
                const colors = labelColors(swatch);
                return {
                  ...current,
                  ...colors,
                  mark: current.mark ? { ...current.mark, ...colors } : null,
                };
              });
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={undo}
            disabled={(!labelDraft && history.length === 0) || saving}
            aria-label={gt`Undo`}
          >
            <Undo2Icon />
            <span className="max-sm:sr-only">{gt`Undo`}</span>
          </Button>
          <Button ref={doneButtonRef} size="sm" onClick={() => void done()} disabled={saving}>
            {gt`Done`}
          </Button>
        </div>
        {failed ? (
          <p role="alert" className="px-2 pb-1 text-xs text-destructive">
            {gt`The drawing could not be saved. Try again or cancel.`}
          </p>
        ) : null}
      </div>
    </>
  );
}
