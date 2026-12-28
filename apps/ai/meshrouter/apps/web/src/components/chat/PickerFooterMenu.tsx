import { type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { composerFloatingLayerProps } from "./composerEventScope";

/** A choice that changes rarely: the picker's footer names it and nests the options in a menu. */
export function PickerFooterMenu(props: {
  align: "start" | "end";
  ariaLabel: string;
  /** The option that takes focus when the menu opens. */
  checkedSelector: string;
  triggerContent: ReactNode;
  triggerClassName?: string;
  triggerProps?: { "data-composer-permissions-trigger"?: boolean };
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <Menu
      open={menuOpen}
      onOpenChange={setMenuOpen}
      onOpenChangeComplete={(open) => {
        if (!open) return;
        // Scrolls too, so a long list opens at the current choice.
        popupRef.current?.querySelector<HTMLElement>(props.checkedSelector)?.focus();
      }}
    >
      <MenuTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            aria-label={props.ariaLabel}
            className={cn(
              "flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-foreground/[0.09] data-popup-open:text-foreground",
              props.triggerClassName,
            )}
            {...props.triggerProps}
          />
        }
      >
        {props.triggerContent}
      </MenuTrigger>
      <MenuPopup
        ref={popupRef}
        side="top"
        align={props.align}
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when focus returns to the pre-open trigger.
          if (
            event.relatedTarget instanceof Node &&
            !event.currentTarget.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setMenuOpen(false);
          }
        }}
        onKeyDown={(event) => {
          const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;
          if (event.key !== "Tab" || modified) return;
          // Tab past the last footer item hits the popover's guard and focuses its trigger.
          event.preventDefault();
          setMenuOpen(false);
          triggerRef.current?.focus();
        }}
      >
        {props.children}
      </MenuPopup>
    </Menu>
  );
}
