import { ChevronRightIcon } from "lucide-react";
import { useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { composerFloatingLayerProps } from "./composerEventScope";

export const PICKER_ROW =
  "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-sm px-2 text-left text-sm text-foreground outline-none hover:bg-foreground/[0.09] focus-visible:bg-foreground/[0.09] disabled:cursor-not-allowed disabled:opacity-64";
export const PICKER_OPTION_ROW = cn(PICKER_ROW, "h-auto py-1");

/** An option's name over its current value. */
export function OptionRowText(props: { label: string; value: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-muted-foreground text-xs">{props.label}</span>
      <span dir="auto" className="truncate text-start">
        {props.value}
      </span>
    </span>
  );
}

export function OptionRowChevron() {
  return (
    <ChevronRightIcon
      aria-hidden="true"
      className="-me-1 size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

/**
 * A picker choice that opens its options beside it, so any number of options leaves the rows in
 * place.
 */
export function PickerOptionMenu(props: {
  trigger: ReactElement;
  triggerContent: ReactNode;
  popupProps?: Omit<ComponentProps<typeof MenuPopup>, "ref" | "children"> & {
    "data-model-picker-account-menu"?: boolean;
  };
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Menu
      open={open}
      // A modal menu would cover the picker, so the next click there would only close it.
      modal={false}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) return;
        const checked = popupRef.current?.querySelector<HTMLElement>(
          '[role="menuitemradio"][aria-checked="true"]',
        );
        checked?.focus({ preventScroll: true });
        checked?.scrollIntoView({ block: "nearest" });
      }}
    >
      {/* No hover opening: an opened menu takes focus, which would steal typing from search. */}
      <MenuTrigger
        ref={triggerRef}
        render={props.trigger}
        onKeyDown={(event) => {
          if (event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {props.triggerContent}
      </MenuTrigger>
      <MenuPopup
        ref={popupRef}
        side="right"
        align="start"
        sideOffset={6}
        // A full-width column on phones leaves no room beside it, so fall below or above.
        collisionAvoidance={{ fallbackAxisSide: "end" }}
        className="max-w-72"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
        {...props.popupProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when a shortcut moves focus programmatically.
          // Check the positioner, not the popup, so Tab through its focus guards still works.
          const container = event.currentTarget.parentElement ?? event.currentTarget;
          if (
            event.relatedTarget instanceof Node &&
            !container.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setOpen(false);
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
      >
        {props.children}
      </MenuPopup>
    </Menu>
  );
}
