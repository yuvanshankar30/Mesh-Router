import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { onTooltipCover, tooltipIsCovered } from "./open-popups";
import { usePortalContainer } from "./portal-container";

function PreviewCard(props: PreviewCardPrimitive.Root.Props) {
  const localActionsRef = useRef<PreviewCardPrimitive.Root.Actions | null>(null);
  const actionsRef = props.actionsRef ?? localActionsRef;
  const [openTrigger, setOpenTrigger] = useState<Element | null>(null);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- a menu that opens over the page closes an open card from behind it
  useEffect(() => {
    if (!openTrigger) return;
    return onTooltipCover(() => {
      if (tooltipIsCovered(openTrigger)) actionsRef.current?.close();
    });
  }, [actionsRef, openTrigger]);
  return (
    <PreviewCardPrimitive.Root
      {...props}
      actionsRef={actionsRef}
      onOpenChange={(open, details) => {
        if (open && tooltipIsCovered(details.trigger)) {
          details.cancel();
          return;
        }
        props.onOpenChange?.(open, details);
        if (!details.isCanceled) setOpenTrigger(open ? (details.trigger ?? null) : null);
      }}
    />
  );
}

function PreviewCardTrigger(props: PreviewCardPrimitive.Trigger.Props) {
  return <PreviewCardPrimitive.Trigger data-slot="preview-card-trigger" {...props} />;
}

function PreviewCardPopup({
  className,
  align = "start",
  side = "top",
  sideOffset = 6,
  ...props
}: PreviewCardPrimitive.Popup.Props & {
  align?: PreviewCardPrimitive.Positioner.Props["align"];
  side?: PreviewCardPrimitive.Positioner.Props["side"];
  sideOffset?: PreviewCardPrimitive.Positioner.Props["sideOffset"];
}) {
  return (
    <PreviewCardPrimitive.Portal container={usePortalContainer()}>
      <PreviewCardPrimitive.Positioner
        align={align}
        className="z-[140] max-w-(--available-width) data-anchor-hidden:pointer-events-none data-anchor-hidden:opacity-0"
        data-slot="preview-card-positioner"
        side={side}
        sideOffset={sideOffset}
      >
        <PreviewCardPrimitive.Popup
          className={cn(
            "origin-(--transform-origin) rounded-lg border bg-popover text-popover-foreground shadow-lg outline-none transition-[scale,opacity] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0",
            className,
          )}
          data-slot="preview-card-popup"
          {...props}
        />
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  );
}

export { PreviewCard, PreviewCardPopup, PreviewCardTrigger };
