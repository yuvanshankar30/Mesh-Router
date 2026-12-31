import { useGT } from "gt-react";

import {
  LABEL_FONT_FAMILY,
  LABEL_FONT_WEIGHT,
  labelDirection,
  labelOutlineWidth,
  type TextLabel,
} from "@meshrouter/client-runtime/preview/annotation-marks";
import { PRIMARY_COLOR, STROKE_COLORS } from "~/lib/annotationColors";
import { cn } from "~/lib/utils";

export function AnnotationTextLabel({ label }: { readonly label: TextLabel }) {
  const direction = labelDirection(label.text);
  return (
    <text
      x={label.x}
      y={label.y}
      fill={label.color}
      stroke={label.outline}
      strokeWidth={labelOutlineWidth(label.size)}
      fontFamily={LABEL_FONT_FAMILY}
      fontWeight={LABEL_FONT_WEIGHT}
      fontSize={label.size}
      direction={direction}
      textAnchor={direction === "rtl" ? "end" : "start"}
      className="whitespace-pre [paint-order:stroke]"
    >
      {label.text}
    </text>
  );
}

export function StrokeColorPicker({
  color,
  onChange,
}: {
  readonly color: string;
  readonly onChange: (color: string) => void;
}) {
  const gt = useGT();
  const colorLabels: Record<string, string> = {
    [PRIMARY_COLOR]: gt`Theme color`,
    "#ef4444": gt({ context: "stroke color" })`Red`,
    "#f59e0b": gt({ context: "stroke color" })`Orange`,
    "#22c55e": gt({ context: "stroke color" })`Green`,
    "#ffffff": gt({ context: "stroke color" })`White`,
    "#000000": gt({ context: "stroke color" })`Black`,
  };

  return (
    <div role="radiogroup" aria-label={gt`Stroke color`} className="flex items-center px-1">
      {STROKE_COLORS.map((swatch) => (
        <button
          key={swatch}
          type="button"
          role="radio"
          aria-checked={color === swatch}
          aria-label={colorLabels[swatch]}
          onClick={() => onChange(swatch)}
          className={cn(
            "flex size-7 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            color === swatch &&
              "bg-accent forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
          )}
        >
          <span
            className="size-4 rounded-full ring-1 ring-foreground/40 ring-inset forced-color-adjust-none"
            style={{ background: swatch }}
          />
        </button>
      ))}
    </div>
  );
}
