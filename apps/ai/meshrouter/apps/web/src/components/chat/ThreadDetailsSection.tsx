import { ChevronRightIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "../../lib/utils";
import {
  THREAD_DETAILS_PANEL_DIVIDER_CLASS,
  THREAD_DETAILS_PANEL_HEADING_CLASS,
} from "./threadDetailsPanelStyles";

export function ThreadDetailsSection({
  headingId,
  title,
  actions,
  separated = true,
  showHeading = true,
  expanded,
  onToggle,
  children,
  ...props
}: Omit<
  ComponentProps<"section">,
  "className" | "style" | "title" | "aria-labelledby" | "onToggle"
> & {
  headingId: string;
  title: string;
  actions?: ReactNode;
  separated?: boolean;
  showHeading?: boolean;
  /** With `onToggle`, the heading opens and closes the section. */
  expanded?: boolean;
  onToggle?: () => void;
}) {
  return (
    <section
      {...props}
      aria-labelledby={showHeading ? headingId : undefined}
      aria-label={showHeading ? undefined : title}
      // A row can still render nothing (a fresh draft quiets Git actions), so an empty section
      // collapses, and a divider only follows a section that has content.
      className={cn(
        "px-2 py-2 has-[>div:last-child:empty]:hidden",
        separated && THREAD_DETAILS_PANEL_DIVIDER_CLASS,
        separated && "[section:not(:has(>div:last-child:empty))~&]:before:block",
      )}
    >
      <div
        className={cn(
          "flex min-h-8 min-w-0 items-center justify-between gap-2 px-2.5",
          !showHeading && "hidden",
        )}
      >
        <h3 id={headingId} className={THREAD_DETAILS_PANEL_HEADING_CLASS}>
          {onToggle ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={onToggle}
              className="flex max-w-full cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span className="min-w-0 truncate">{title}</span>
              <ChevronRightIcon
                aria-hidden
                className={cn("size-3.5 shrink-0 rtl:-scale-x-100", expanded && "rotate-90")}
              />
            </button>
          ) : (
            title
          )}
        </h3>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
