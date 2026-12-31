import type { InspectedElement } from "@meshrouter/client-runtime/preview/browser-annotation";
import { T, useGT, Var } from "gt-react";
import { CopyIcon, Trash2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";

const CARD_WIDTH = 272;
const CARD_ROOM = 240;
const EDGE = 8;

interface Place {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

function Row({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-20 shrink-0 text-muted-foreground">{name}</dt>
      <dd className="min-w-0 flex-1 wrap-anywhere">{children}</dd>
    </div>
  );
}

function ColorValue({ value }: { readonly value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5" dir="ltr">
      {CSS.supports("color", value) ? (
        <span
          className="size-3 shrink-0 rounded-sm ring-1 ring-foreground/20 ring-inset forced-color-adjust-none"
          style={{ backgroundColor: value }}
        />
      ) : null}
      <span className="font-mono">{value}</span>
    </span>
  );
}

/** Everything here is text from the page, shown as text and nothing else. */
export function InspectedElementCard({
  element,
  label,
  at,
  stage,
  onRemove,
  onClose,
}: {
  readonly element: InspectedElement;
  readonly label: string;
  readonly at: Place;
  readonly stage: Pick<Place, "width" | "height">;
  readonly onRemove: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { styles } = element;
  const width = Math.min(CARD_WIDTH, stage.width - EDGE * 2);
  const left = Math.max(EDGE, Math.min(at.left, stage.width - width - EDGE));
  const below = at.top + at.height + EDGE;
  const place =
    below + CARD_ROOM <= stage.height
      ? { top: Math.max(EDGE, below), maxHeight: stage.height - below - EDGE }
      : at.top - EDGE >= CARD_ROOM
        ? {
            bottom: Math.max(EDGE, stage.height - at.top + EDGE),
            maxHeight: Math.min(at.top, stage.height) - EDGE * 2,
          }
        : { bottom: EDGE, maxHeight: stage.height - EDGE * 2 };

  const copySelector = () =>
    void writeTextToClipboard(element.selector).then(
      () => toastManager.add({ type: "success", title: gt`Selector copied` }),
      () => toastManager.add({ type: "error", title: gt`Could not copy the selector.` }),
    );

  return (
    <div
      role="dialog"
      aria-label={gt`Picked element`}
      data-browser-element-card
      className="absolute z-10 flex flex-col gap-2 overflow-y-auto rounded-lg border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-lg"
      style={{ left, width, ...place }}
    >
      <div className="flex shrink-0 items-start gap-1">
        <span className="min-w-0 flex-1 font-mono font-medium wrap-anywhere" dir="ltr">
          {label}
        </span>
        <span className="shrink-0 pt-px tabular-nums text-muted-foreground" dir="ltr">
          {Math.round(element.box.width)} × {Math.round(element.box.height)}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          type="button"
          aria-label={gt({ context: "verb, closes a card" })`Close`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      {/* The buttons stay in sight under details longer than the card. */}
      <dl className="flex min-h-16 flex-col gap-1 overflow-y-auto overscroll-contain">
        <Row name={gt({ context: "CSS selector" })`Selector`}>
          <span className="font-mono" dir="ltr">
            {element.selector}
          </span>
        </Row>
        {element.text ? (
          <Row name={gt({ context: "an element's words" })`Text`}>
            <span className="line-clamp-2" dir="auto">
              {element.text}
            </span>
          </Row>
        ) : null}
        {element.role || element.name ? (
          <Row name={gt({ context: "an element's accessible role and name" })`Accessible as`}>
            {[element.role, element.name && `“${element.name}”`].filter(Boolean).join(" ")}
          </Row>
        ) : null}
        <Row name={gt({ context: "text color of an element" })`Color`}>
          <ColorValue value={styles.color ?? ""} />
        </Row>
        <Row name={gt({ context: "background color of an element" })`Background`}>
          <ColorValue value={styles["background-color"] ?? ""} />
        </Row>
        <Row name={gt({ context: "typeface, size and weight" })`Font`}>
          <span dir="ltr">
            {styles["font-size"]} / {styles["line-height"]}, {styles["font-weight"]},{" "}
            {styles["font-family"]}
          </span>
        </Row>
        <Row name={gt({ context: "space outside an element" })`Margin`}>
          <span dir="ltr">{styles.margin}</span>
        </Row>
        <Row name={gt({ context: "space inside an element" })`Padding`}>
          <span dir="ltr">{styles.padding}</span>
        </Row>
        {element.component ? (
          <Row name={gt({ context: "user interface component in code" })`Component`}>
            <span className="font-mono" dir="ltr">
              {element.component}
            </span>
          </Row>
        ) : null}
        {element.file ? (
          <Row name={gt({ context: "source code file" })`Source`}>
            <span className="font-mono" dir="ltr">
              {element.file}
              {element.line === null ? null : `:${element.line}`}
            </span>
          </Row>
        ) : null}
      </dl>
      {element.hidden > 0 ? (
        <p className="shrink-0 text-muted-foreground">
          <T>
            Hidden parts left out of the chat: <Var>{element.hidden}</Var>
          </T>
        </p>
      ) : null}
      <div className="flex shrink-0 flex-wrap gap-1">
        <Button variant="outline" size="xs" type="button" onClick={copySelector}>
          <CopyIcon />
          {gt`Copy selector`}
        </Button>
        <Button variant="ghost" size="xs" type="button" onClick={onRemove}>
          <Trash2Icon />
          {gt({ context: "verb, removes a mark" })`Remove`}
        </Button>
      </div>
    </div>
  );
}
