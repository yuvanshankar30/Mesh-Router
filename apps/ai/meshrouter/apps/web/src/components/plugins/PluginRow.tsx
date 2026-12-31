import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PluginItem } from "@t3tools/contracts/plugins";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";
import { Fragment } from "react";

import { cn } from "../../lib/utils";
import { SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { PluginIcon, usePluginIcons } from "./PluginIcon";
import { isPluginInstalled } from "./pluginLists";
import { pluginAgentName, pluginTypeLabel } from "./pluginText";

/** One, two, three or four columns, by the width of the page's box and not of the window. */
export const PLUGIN_GRID_CLASS =
  "grid grid-cols-1 gap-x-8 @2xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4";

/**
 * How many of a section's items are drawn: `wide` of them, and only `narrow` in one column.
 * Both pairs the front page uses, written out so the styles exist.
 */
export const PLUGIN_SECTION_LIMITS = {
  large: { wide: 12, narrow: 6, className: "nth-[n+7]:hidden @2xl:nth-[n+7]:block" },
  small: { wide: 8, narrow: 4, className: "nth-[n+5]:hidden @2xl:nth-[n+5]:block" },
} as const;

export interface PluginRowsProps {
  readonly environmentId: EnvironmentId;
  readonly items: ReadonlyArray<PluginItem>;
  readonly installed: ReadonlySet<string>;
  /** Whether the computer has plugins of more than one agent, so a row says whose it is. */
  readonly showAgents: boolean;
  readonly onOpen: (item: PluginItem) => void;
  /** On each cell, to leave some out in one column. */
  readonly className?: string;
}

/** A group of rows that asks for its icons together. The cells go straight into a grid. */
export function PluginRows({
  environmentId,
  items,
  installed,
  showAgents,
  onOpen,
  className,
}: PluginRowsProps) {
  const icons = usePluginIcons(
    environmentId,
    items.map((item) => item.id),
  );
  return items.map((item) => (
    <li key={item.id} className={cn("min-w-0", className)}>
      <PluginRow
        item={item}
        icon={icons[item.id]}
        installed={isPluginInstalled(item, installed)}
        showAgents={showAgents}
        onOpen={() => onOpen(item)}
      />
    </li>
  ));
}

export function PluginRow({
  item,
  icon,
  installed,
  showAgents,
  onOpen,
}: {
  readonly item: PluginItem;
  readonly icon: string | undefined;
  readonly installed: boolean;
  readonly showAgents: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const meta = [
    pluginTypeLabel(item, m),
    item.publisher === undefined ? item.repository : gt`By ${{ publisher: item.publisher }}`,
    showAgents ? item.agents.map(pluginAgentName).join(", ") : undefined,
  ].filter((part) => part !== undefined && part !== "");
  return (
    <button
      type="button"
      data-plugin-row
      onClick={onOpen}
      className="group flex w-full min-w-0 items-start gap-3 rounded-md text-start hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <PluginIcon name={item.name} icon={icon} className="mt-3 size-9" />
      <span className="flex min-w-0 flex-1 items-center gap-2 border-b border-border/60 py-3">
        <span className="flex min-w-0 flex-1 flex-col">
          <span dir="auto" className="truncate text-sm font-medium text-foreground">
            {item.name}
          </span>
          {/* The line stays without a description, so rows stay level across columns. */}
          <span dir="auto" className="truncate text-xs text-muted-foreground">
            {item.description || "\u00a0"}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {meta.map((part, index) => (
              <Fragment key={part}>
                {index > 0 ? " · " : null}
                <bdi>{part}</bdi>
              </Fragment>
            ))}
          </span>
        </span>
        {installed ? (
          <span role="img" aria-label={gt`Installed`} className="me-1 flex shrink-0">
            <CheckIcon aria-hidden className="size-4 text-muted-foreground" />
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** Rows of the real height, standing in until a first answer. Still: nothing of ours moves on. */
export function PluginRowSkeletons({ count }: { readonly count: number }) {
  return (
    <div aria-hidden data-plugin-skeletons className={PLUGIN_GRID_CLASS}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-start gap-3">
          <div className="mt-3 size-9 shrink-0 rounded-lg bg-muted" />
          <div className="min-w-0 flex-1 border-b border-border/60 py-3">
            <div className="flex h-[3.5rem] flex-col justify-between py-1">
              <div className="h-3 w-1/3 rounded-sm bg-muted" />
              <div className="h-3 w-4/5 rounded-sm bg-muted" />
              <div className="h-2.5 w-2/5 rounded-sm bg-muted" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The way to the page from Settings. */
export function PluginsSettingsRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <SettingsSection title={gt`Plugins`}>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {gt`Plugins and MCP servers`}
        </span>
        <Button
          size="sm"
          variant="outline"
          aria-label={gt`Open plugins`}
          onClick={() => void navigate({ to: "/plugins", search: { env: environmentId } })}
        >
          {gt({ context: "verb, opens a page" })`Open`}
        </Button>
      </div>
    </SettingsSection>
  );
}
