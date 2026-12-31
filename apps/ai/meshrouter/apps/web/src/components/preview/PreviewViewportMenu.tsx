import type { PreviewViewportSetting } from "@meshrouter/contracts/preview";
import {
  DESKTOP_VIEWPORTS,
  DEVICE_VIEWPORTS,
  rotatedViewport,
  type SizedViewport,
  viewportRow,
  viewportSizeKey,
  viewportSizeLabel,
} from "@meshrouter/client-runtime/preview/viewport-rows";
import { T, useGT, useMessages } from "gt-react";

import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "~/components/ui/menu";

function Size({ width, height }: { readonly width: number; readonly height: number }) {
  return (
    <span className="tabular-nums" dir="ltr">
      {viewportSizeLabel({ width, height })}
    </span>
  );
}

export function PreviewViewportMenu({
  disabled,
  viewport,
  onChange,
  onCustom,
}: {
  readonly disabled: boolean;
  readonly viewport: PreviewViewportSetting;
  readonly onChange: (viewport: PreviewViewportSetting) => void;
  readonly onCustom: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const current = viewportRow(viewport);
  const row = (size: SizedViewport, label?: string) => {
    const key = viewportSizeKey(size);
    return (
      <MenuRadioItem key={key} value={key} closeOnClick onClick={() => onChange(size)}>
        <span className="flex items-center gap-4">
          {label ? <span>{label}</span> : <Size {...size} />}{" "}
          <span className="ms-auto flex items-center gap-2 text-xs text-muted-foreground">
            {label ? <Size {...size} /> : null}
            <MenuRadioItemIndicator />
          </span>
        </span>
      </MenuRadioItem>
    );
  };
  return (
    <MenuSub>
      <MenuSubTrigger disabled={disabled}>
        <T context="page size in the browser">Viewport</T>
      </MenuSubTrigger>
      <MenuSubPopup>
        <MenuRadioGroup value={current}>
          <MenuRadioItem value="fill" closeOnClick onClick={() => onChange({ _tag: "fill" })}>
            <span className="flex items-center gap-4">
              <T context="page takes the whole browser panel">Fill panel</T>
              <MenuRadioItemIndicator className="ms-auto" />
            </span>
          </MenuRadioItem>
          <MenuGroup>
            <MenuGroupLabel>
              <T context="kind of device">Desktop</T>
            </MenuGroupLabel>
            {DESKTOP_VIEWPORTS.map((size) => row(size))}
          </MenuGroup>
          <MenuGroup>
            <MenuGroupLabel>
              <T context="kinds of device">Tablet and phone</T>
            </MenuGroupLabel>
            {DEVICE_VIEWPORTS.map((device) => row(device.viewport, m(device.label)))}
          </MenuGroup>
          <MenuSeparator />
          <MenuRadioItem value="custom" closeOnClick onClick={onCustom}>
            <span className="flex items-center gap-4">
              <span>{gt`Custom size…`}</span>
              <span className="ms-auto flex items-center gap-2 text-xs text-muted-foreground">
                {current === "custom" && viewport._tag !== "fill" ? <Size {...viewport} /> : null}
                <MenuRadioItemIndicator />
              </span>
            </span>
          </MenuRadioItem>
        </MenuRadioGroup>
        <MenuItem
          disabled={viewport._tag === "fill"}
          onClick={() => {
            if (viewport._tag !== "fill") onChange(rotatedViewport(viewport));
          }}
        >
          <T context="verb, swaps width and height">Rotate</T>
        </MenuItem>
      </MenuSubPopup>
    </MenuSub>
  );
}
