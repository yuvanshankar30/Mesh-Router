import type {
  PluginItem,
  PluginKindFilter,
  PluginSectionId,
  PluginSort,
} from "@meshrouter/contracts/plugins";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";

/** What the page shows, kept in the address so Back, Forward and a reload return to it. */
export interface PluginsSearch {
  readonly env?: string | undefined;
  /** One item's own page, over whatever list the rest of the address names. */
  readonly item?: string | undefined;
  /** A list in full. Unset: the front page, or the results when there is a query or a filter. */
  readonly view?: "installed" | "all" | "categories" | "marketplaces" | PluginSectionId | undefined;
  readonly q?: string | undefined;
  readonly kind?: Exclude<PluginKindFilter, "all"> | undefined;
  readonly category?: string | undefined;
  readonly marketplace?: string | undefined;
  readonly agent?: string | undefined;
  /** Not `sort`: the pull requests page has other values under that name. */
  readonly order?: PluginSort | undefined;
}

/** What every part of the page gets. */
export interface PluginsPageProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  /** Whether this session may install, change and add things on the computer. */
  readonly canManage: boolean;
  /**
   * Goes to another part of the page, as a step Back undoes. The computer stays the same. `row` is
   * the item's own row, for its page to show until the rest is there.
   */
  readonly open: (next: Omit<PluginsSearch, "env">, row?: PluginItem) => void;
  /** Changes what this part shows without a new step for Back. */
  readonly replace: (next: Omit<PluginsSearch, "env">) => void;
}

const VIEWS: ReadonlySet<unknown> = new Set([
  "installed",
  "all",
  "categories",
  "marketplaces",
  "popular",
  "workflows",
  "featured",
  "updated",
]);
const ORDERS: ReadonlySet<unknown> = new Set(["best", "installs", "updated", "name"]);

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() !== "" && value.length <= max ? value : undefined;

/** Reads the address. A value it doesn't know is dropped. */
export function readPluginsSearch(raw: Record<string, unknown>): PluginsSearch {
  return {
    env: text(raw.env, 200),
    item: text(raw.item, 512),
    view: VIEWS.has(raw.view) ? (raw.view as PluginsSearch["view"]) : undefined,
    // A query of digits arrives as a number.
    q: text(typeof raw.q === "number" ? String(raw.q) : raw.q, 100),
    kind: raw.kind === "connectors" || raw.kind === "skills" ? raw.kind : undefined,
    category: text(raw.category, 100),
    marketplace: text(raw.marketplace, 200),
    agent: text(raw.agent, 100),
    order: ORDERS.has(raw.order) ? (raw.order as PluginSort) : undefined,
  };
}
