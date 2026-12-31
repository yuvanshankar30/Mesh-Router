import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { PLUGINS_PAGE_SIZE } from "@meshrouter/contracts/plugins";

import { cn } from "../../lib/utils";
import { pluginsEnvironment } from "../../state/plugins";
import { useEnvironmentQueryData } from "../../state/query";

const NO_ICONS: Readonly<Record<string, string>> = {};

/** The icons of the items on screen, asked for together. At most one page of them. */
export function usePluginIcons(
  environmentId: EnvironmentId,
  ids: ReadonlyArray<string>,
): Readonly<Record<string, string>> {
  const wanted = ids.slice(0, PLUGINS_PAGE_SIZE);
  return (
    useEnvironmentQueryData(
      wanted.length === 0
        ? null
        : pluginsEnvironment.icons({ environmentId, input: { ids: wanted } }),
    )?.icons ?? NO_ICONS
  );
}

/** An item's icon on a plain tile. Its first letter holds the place until there is one. */
export function PluginIcon({
  name,
  icon,
  className = "size-9",
}: {
  readonly name: string;
  readonly icon: string | undefined;
  /** Sets the size. */
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-sm font-medium text-muted-foreground uppercase",
        className,
      )}
    >
      {icon === undefined ? (
        [...name.replace(/^[^\p{L}\p{N}]+/u, "")][0]
      ) : (
        <img src={icon} alt="" className="size-full object-cover" />
      )}
    </span>
  );
}
