import {
  PREVIEW_VIEWPORT_MAX_AREA,
  PREVIEW_VIEWPORT_MAX_DIMENSION,
  PREVIEW_VIEWPORT_MIN_DIMENSION,
  type PreviewViewportSetting,
} from "@meshrouter/contracts/preview";
import {
  PREVIEW_VIEWPORT_PRESETS,
  resolvePreviewViewport,
} from "@meshrouter/shared/previewViewport";

export type SizedViewport = Exclude<PreviewViewportSetting, { readonly _tag: "fill" }>;

// Plain sizes, not presets: a server from before this menu refuses a preset it does not know.
export const DESKTOP_VIEWPORTS: ReadonlyArray<SizedViewport> = [
  { _tag: "freeform", width: 1920, height: 1080 },
  { _tag: "freeform", width: 1440, height: 900 },
  { _tag: "freeform", width: 1280, height: 720 },
  { _tag: "freeform", width: 1200, height: 800 },
  { _tag: "freeform", width: 1024, height: 768 },
];
export const DEVICE_VIEWPORTS = (["ipad-mini", "iphone-12-pro", "iphone-se"] as const).map(
  (preset) => ({
    label: PREVIEW_VIEWPORT_PRESETS.find((candidate) => candidate.id === preset)!.label,
    viewport: resolvePreviewViewport({ mode: "preset", preset }) as SizedViewport,
  }),
);

export const viewportSizeKey = ({
  width,
  height,
}: {
  readonly width: number;
  readonly height: number;
}) => `${width}x${height}`;
export const viewportSizeLabel = ({
  width,
  height,
}: {
  readonly width: number;
  readonly height: number;
}) => `${width} × ${height}`;
export const rotatedViewport = <Viewport extends SizedViewport>(viewport: Viewport): Viewport => ({
  ...viewport,
  width: viewport.height,
  height: viewport.width,
});

/** Reads a typed size such as "1200 x 800"; null when it is none, or one no page can have. */
export function parseViewportSize(text: string): SizedViewport | null {
  const [width = 0, height = 0, ...rest] = (text.match(/\d+/g) ?? []).map(Number);
  const sides = [width, height];
  if (
    rest.length > 0 ||
    Math.min(...sides) < PREVIEW_VIEWPORT_MIN_DIMENSION ||
    Math.max(...sides) > PREVIEW_VIEWPORT_MAX_DIMENSION ||
    width * height > PREVIEW_VIEWPORT_MAX_AREA
  )
    return null;
  return { _tag: "freeform", width, height };
}

/** The menu row a viewport belongs to; a rotated size stays on its own row. */
export function viewportRow(viewport: PreviewViewportSetting): string {
  if (viewport._tag === "fill") return "fill";
  const rows = [...DESKTOP_VIEWPORTS, ...DEVICE_VIEWPORTS.map((device) => device.viewport)];
  const keys = rows.map(viewportSizeKey);
  return (
    [viewportSizeKey(viewport), viewportSizeKey(rotatedViewport(viewport))].find((key) =>
      keys.includes(key),
    ) ?? "custom"
  );
}
