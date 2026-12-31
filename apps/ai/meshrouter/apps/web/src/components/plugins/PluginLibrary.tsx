import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  PLUGINS_PAGE_SIZE,
  type PluginCategory,
  type PluginItem,
  type PluginSectionId,
  type PluginsOverview,
  type PluginsRegistrySearchInput,
} from "@t3tools/contracts/plugins";
import { part, plural, useGT, useMessages } from "gt-react";
import { ArrowRightIcon, EllipsisIcon, LaptopIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { useDelayedStatus } from "../../hooks/useDelayedStatus";
import { cn } from "../../lib/utils";
import { pluginsEnvironment } from "../../state/plugins";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { AddPluginMenu } from "./AddPluginMenu";
import { pluginCategoryIcon, pluginCategoryName } from "./pluginCategories";
import {
  installedPluginIds,
  joinPluginPages,
  pluginListKey,
  registryQueryOf,
  showsPluginResults,
  useLastValue,
  usePluginSearchPages,
  useQueryPages,
} from "./pluginLists";
import {
  PLUGIN_GRID_CLASS,
  PLUGIN_SECTION_LIMITS,
  PluginRows,
  PluginRowSkeletons,
} from "./PluginRow";
import { PluginToolbar, type PluginFilterChange } from "./PluginToolbar";
import type { PluginsPageProps, PluginsSearch } from "./pluginsSearch";
import { pluginAgentName } from "./pluginText";
import { YourPluginsSection } from "./YourPlugins";

/** Typing reaches the list after this, and the open registry after as long again. */
const TYPE_DELAY_MS = 250;
/** Registry rows drawn before "Show more". */
const REGISTRY_FIRST = 12;
const MAX_FRONT_CATEGORIES = 20;
const SECTION_ORDER: ReadonlyArray<PluginSectionId> = [
  "popular",
  "workflows",
  "featured",
  "updated",
];

type Open = PluginsPageProps["open"];

/** The name of the list the address shows, for its title and the breadcrumb. */
export function usePluginListTitle(
  search: PluginsSearch,
  categories: ReadonlyArray<PluginCategory>,
): string {
  const gt = useGT();
  const m = useMessages();
  if (search.view === "installed") return gt`Your plugins`;
  if (search.q !== undefined) return gt`Results for “${{ query: search.q }}”`;
  if (search.category !== undefined) {
    const known = categories.find((category) => category.id === search.category);
    return pluginCategoryName({ id: search.category, name: known?.name ?? search.category }, m);
  }
  if (search.marketplace !== undefined) return search.marketplace;
  if (search.view === "categories") return gt`Categories`;
  if (search.view === "marketplaces") return gt`On this computer`;
  const popular =
    search.kind === "connectors"
      ? gt`Popular connectors`
      : search.kind === "skills"
        ? gt`Popular skills`
        : gt`Popular plugins`;
  if (search.view === "popular") return popular;
  if (search.view === "workflows") return gt`Popular workflows`;
  if (search.view === "featured") return gt`Featured by Codex`;
  if (search.view === "updated") return gt`Recently updated`;
  return search.kind === "connectors"
    ? gt`All connectors`
    : search.kind === "skills"
      ? gt`All skills`
      : gt`All plugins`;
}

/** The front page, the results and every "Show all" list. */
export function PluginLibrary({
  search,
  replace,
  hidden = false,
  footer,
  ...page
}: PluginsPageProps & {
  readonly search: PluginsSearch;
  /** Changes the query or a filter without a new step for Back. */
  readonly replace: (next: Omit<PluginsSearch, "env">) => void;
  /** Kept mounted under another page, so it must not move the address. */
  readonly hidden?: boolean;
  readonly footer?: ReactNode;
}) {
  const gt = useGT();
  const { environmentId, environmentLabel, canManage, open } = page;
  const kind = search.kind ?? "all";
  const overviewQuery = useEnvironmentQuery(
    pluginsEnvironment.overview({ environmentId, input: { kind } }),
  );
  const overview = useLastValue(overviewQuery.data);
  const installedQuery = useEnvironmentQuery(
    canManage ? pluginsEnvironment.installed({ environmentId, input: {} }) : null,
  );
  const installed = installedPluginIds(installedQuery.data?.plugins ?? []);
  const denied = useEnvironmentScopeDenied(environmentId, AuthProvidersManageScope);
  const title = usePluginListTitle(search, overview?.categories ?? []);

  // The field follows what is typed; the address follows the field.
  const [draft, setDraft] = useState(search.q ?? "");
  const [seenQuery, setSeenQuery] = useState(search.q);
  if (search.q !== seenQuery) {
    setSeenQuery(search.q);
    if (search.q !== queryOf(draft)) setDraft(search.q ?? "");
  }
  const { env: _env, item: _item, ...current } = search;
  const submitQuery = useEffectEvent((q: string | undefined) => {
    // A query searches everything, so it leaves a section or a page of tiles.
    const next = { ...current, q, view: q === undefined ? current.view : undefined };
    // The first letter is a step Back undoes; the rest replace it.
    (current.q === undefined ? open : replace)(next);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a debounce timer for the address
  useEffect(() => {
    const q = queryOf(draft);
    if (hidden || q === search.q) return;
    const timer = setTimeout(() => submitQuery(q), q === undefined ? 0 : TYPE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, search.q, hidden]);

  const openItem = (item: PluginItem) => open({ ...current, item: item.id });
  const front = !showsPluginResults(search) && search.view === undefined;
  const change = (next: PluginFilterChange) => {
    // Picking a filter on the front page is a step; the switch and later changes are not.
    const step = front && !("kind" in next);
    // A filter narrows rows, so it leaves a page of tiles, which has none.
    const tiles =
      !("kind" in next) && (current.view === "categories" || current.view === "marketplaces");
    (step ? open : replace)({ ...current, ...(tiles ? { view: undefined } : {}), ...next });
  };

  const refresh = useAtomCommand(pluginsEnvironment.refresh, { reportFailure: false });
  const [refreshing, setRefreshing] = useState(false);
  const runRefresh = async () => {
    setRefreshing(true);
    const result = await refresh({ environmentId, input: {} });
    setRefreshing(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({ type: "error", title: gt`Couldn't refresh the lists` });
    }
  };

  const results = showsPluginResults(search);
  const noAgents = overview !== null && overview.sources.length === 0;
  // Grey rows wait 300 ms, and go as soon as there is something to say.
  const waiting = overview === null && overviewQuery.isPending;
  const slow = useDelayedStatus(environmentId, waiting ? "loading" : null, 300) !== null;
  const loading = waiting && slow;
  const stale = overview?.sources.filter((source) => source.state !== "fresh") ?? [];
  const bothAgents = (overview?.sources.length ?? 0) > 1;

  return (
    <div className="@container mx-auto flex w-full max-w-[90rem] flex-col px-5 pt-6 pb-16 sm:px-8">
      <div className="flex items-center gap-3">
        <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold text-foreground">
          {gt`Plugins`}
        </h1>
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon"
                variant="ghost"
                aria-label={gt`More actions`}
                className="pointer-coarse:size-11"
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem disabled={refreshing} onClick={() => void runRefresh()}>
              {refreshing ? gt`Refreshing…` : gt`Refresh lists`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>

      <PluginToolbar
        page={page}
        search={search}
        overview={overview}
        draft={draft}
        onDraft={setDraft}
        onChange={change}
      />

      <div className="flex flex-col gap-10">
        {denied ? (
          <p className="text-sm text-muted-foreground">
            {gt`You can look, but this device may not change ${{ computer: environmentLabel }}.`}
          </p>
        ) : null}
        {stale.length > 0 ? (
          <div className="-mb-4 flex flex-col gap-1">
            {stale.map((source) => (
              <Note
                key={source.driver}
                action={
                  <Button size="sm" variant="ghost" onClick={() => void runRefresh()}>
                    {gt`Retry`}
                  </Button>
                }
              >
                {source.state === "saved" && source.readAt !== undefined
                  ? gt`${{ agent: pluginAgentName(source.driver) }}'s list didn't load. This one is from ${{ date: shortDate(source.readAt) }}.`
                  : gt`${{ agent: pluginAgentName(source.driver) }}'s list didn't load.`}
              </Note>
            ))}
          </div>
        ) : null}
        {overview === null && overviewQuery.error !== null ? (
          <Note
            action={
              <Button size="sm" variant="outline" onClick={overviewQuery.refresh}>
                {gt`Retry`}
              </Button>
            }
          >
            {gt`Couldn't load the plugins.`} <bdi>{overviewQuery.error}</bdi>
          </Note>
        ) : null}
        {results ? (
          <Results
            environmentId={environmentId}
            search={search}
            title={title}
            installed={installed}
            showAgents={bothAgents}
            onOpen={openItem}
          />
        ) : search.view === "categories" ? (
          <section>
            <SectionHeading title={title} />
            <Categories
              categories={overview?.categories ?? []}
              counts
              open={open}
              kind={search.kind}
            />
            {overview !== null && overview.categories.length === 0 ? (
              <Empty>{gt`Nothing here yet.`}</Empty>
            ) : null}
            {loading ? <PluginRowSkeletons count={8} /> : null}
          </section>
        ) : search.view === "marketplaces" ? (
          <section>
            <SectionHeading title={title} />
            <Marketplaces marketplaces={overview?.marketplaces ?? []} open={open} />
            {overview !== null && overview.marketplaces.length === 0 ? (
              <Empty>{gt`Nothing here yet.`}</Empty>
            ) : null}
            {loading ? <PluginRowSkeletons count={8} /> : null}
          </section>
        ) : (
          <>
            {noAgents ? (
              <div className="flex flex-col items-start gap-3">
                <p className="text-sm text-muted-foreground">
                  {gt`Plugins need Claude Code or Codex on this computer. MCP servers work with every agent.`}
                </p>
                {canManage ? <AddPluginMenu {...page} /> : null}
              </div>
            ) : null}
            {canManage ? <YourPluginsSection {...page} kind={kind} /> : null}
            {loading ? <PluginRowSkeletons count={12} /> : null}
            {overview === null ? null : (
              <FrontSections
                environmentId={environmentId}
                overview={overview}
                search={search}
                installed={installed}
                showAgents={bothAgents}
                open={open}
                onOpen={openItem}
              />
            )}
          </>
        )}
        {footer}
      </div>
    </div>
  );
}

function queryOf(draft: string): string | undefined {
  return draft.trim().slice(0, 100) || undefined;
}

const shortDate = (date: string) =>
  new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(date));

function Note({ children, action }: { readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="min-w-0 text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}

function Empty({ children }: { readonly children: ReactNode }) {
  return <p className="py-6 text-sm text-muted-foreground">{children}</p>;
}

function SectionHeading({
  title,
  detail,
  showAll,
  oneColumnOnly = false,
}: {
  readonly title: string;
  readonly detail?: string | undefined;
  readonly showAll?: (() => void) | undefined;
  /** Two columns and more already show everything, so "Show all" is for one column. */
  readonly oneColumnOnly?: boolean;
}) {
  const gt = useGT();
  return (
    <div className="mb-1 flex min-h-9 items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <h2 dir="auto" className="min-w-0 truncate text-sm font-semibold text-foreground">
          {title}
        </h2>
        {detail === undefined ? null : (
          <span className="min-w-0 truncate text-xs text-muted-foreground">{detail}</span>
        )}
      </div>
      {showAll === undefined ? null : (
        <span className={cn("shrink-0", oneColumnOnly && "@2xl:hidden")}>
          <Button
            size="sm"
            variant="ghost"
            className="pointer-coarse:h-11"
            aria-label={gt`Show all: ${{ list: title }}`}
            onClick={showAll}
          >
            {gt`Show all`}
            <ArrowRightIcon aria-hidden className="rtl:rotate-180" />
          </Button>
        </span>
      )}
    </div>
  );
}

/**
 * Whether "Show all" has anything left to show: always past the wide limit, only in one column
 * between the two, never under them.
 */
function showAllFor(total: number, limit: { readonly wide: number; readonly narrow: number }) {
  if (total <= limit.narrow) return "none";
  return total > limit.wide ? "always" : "oneColumn";
}

function FrontSections({
  environmentId,
  overview,
  search,
  installed,
  showAgents,
  open,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly overview: PluginsOverview;
  readonly search: PluginsSearch;
  readonly installed: ReadonlySet<string>;
  readonly showAgents: boolean;
  readonly open: Open;
  readonly onOpen: (item: PluginItem) => void;
}) {
  const gt = useGT();
  const kind = search.kind ?? "all";
  const sections = new Map(overview.sections.map((section) => [section.id, section]));
  const popularIds = new Set(sections.get("popular")?.items.map((item) => item.id));
  const titles: Record<PluginSectionId, string> = {
    popular:
      kind === "connectors"
        ? gt`Popular connectors`
        : kind === "skills"
          ? gt`Popular skills`
          : gt`Popular plugins`,
    workflows: gt`Popular workflows`,
    featured: gt`Featured by Codex`,
    updated: gt`Recently updated`,
  };
  const drivers = new Set<string>(overview.sources.map((source) => source.driver));
  const added =
    drivers.has("claudeAgent") && drivers.has("codex")
      ? gt`Marketplaces added with Claude Code or Codex`
      : drivers.has("codex")
        ? gt`Marketplaces added with Codex`
        : drivers.has("claudeAgent")
          ? gt`Marketplaces added with Claude Code`
          : undefined;
  const marketplaceLimit = PLUGIN_SECTION_LIMITS.small;
  const allMarketplaces = showAllFor(overview.marketplaces.length, marketplaceLimit);
  return (
    <>
      {SECTION_ORDER.map((id) => {
        const section = sections.get(id);
        if (section === undefined || (id === "workflows" && kind !== "all")) return null;
        const limit =
          PLUGIN_SECTION_LIMITS[id === "popular" || id === "workflows" ? "large" : "small"];
        const items = (
          id === "workflows"
            ? section.items.filter((item) => !popularIds.has(item.id))
            : section.items
        ).slice(0, limit.wide);
        if (items.length === 0) return null;
        const all = showAllFor(Math.max(section.total, items.length), limit);
        return (
          <section key={id} data-plugin-section={id}>
            <SectionHeading
              title={titles[id]}
              showAll={all === "none" ? undefined : () => open({ view: id, kind: search.kind })}
              oneColumnOnly={all === "oneColumn"}
            />
            <ul className={PLUGIN_GRID_CLASS}>
              <PluginRows
                environmentId={environmentId}
                items={items}
                installed={installed}
                showAgents={showAgents}
                onOpen={onOpen}
                className={limit.className}
              />
            </ul>
          </section>
        );
      })}
      {kind === "connectors" ? (
        <section data-plugin-section="registry-hint">
          <SectionHeading title={gt`More MCP servers`} />
          <p className="text-sm text-muted-foreground">
            {gt`Type a name above to search the open MCP registry.`}
          </p>
        </section>
      ) : null}
      {overview.categories.length > 0 ? (
        <section data-plugin-section="categories">
          <SectionHeading
            title={gt`Categories`}
            showAll={
              overview.categories.length > MAX_FRONT_CATEGORIES
                ? () => open({ view: "categories", kind: search.kind })
                : undefined
            }
          />
          <Categories
            categories={overview.categories.slice(0, MAX_FRONT_CATEGORIES)}
            open={open}
            kind={search.kind}
          />
        </section>
      ) : null}
      {overview.marketplaces.length > 0 ? (
        <section data-plugin-section="marketplaces">
          <SectionHeading
            title={gt`On this computer`}
            detail={added}
            showAll={allMarketplaces === "none" ? undefined : () => open({ view: "marketplaces" })}
            oneColumnOnly={allMarketplaces === "oneColumn"}
          />
          <Marketplaces
            marketplaces={overview.marketplaces.slice(0, marketplaceLimit.wide)}
            open={open}
            className={marketplaceLimit.className}
          />
        </section>
      ) : null}
    </>
  );
}

function Categories({
  categories,
  counts = false,
  kind,
  open,
}: {
  readonly categories: ReadonlyArray<PluginCategory>;
  readonly counts?: boolean;
  readonly kind: PluginsSearch["kind"];
  readonly open: Open;
}) {
  const m = useMessages();
  return (
    <ul className="grid grid-cols-2 gap-x-8 @2xl:grid-cols-3 @5xl:grid-cols-4 @7xl:grid-cols-6">
      {categories.map((category) => {
        const Icon = pluginCategoryIcon(category.id);
        return (
          <li key={category.id} className="min-w-0">
            <button
              type="button"
              data-plugin-category={category.id}
              onClick={() => open({ category: category.id, kind })}
              className="flex h-9 w-full min-w-0 items-center gap-2.5 rounded-md px-1 text-start text-sm text-foreground hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-11"
            >
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {pluginCategoryName(category, m)}
              </span>
              {counts ? (
                <span className="shrink-0 text-xs text-muted-foreground">{category.count}</span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Marketplaces({
  marketplaces,
  open,
  className = "",
}: {
  readonly marketplaces: PluginsOverview["marketplaces"];
  readonly open: Open;
  readonly className?: string;
}) {
  return (
    <ul className={PLUGIN_GRID_CLASS}>
      {marketplaces.map((marketplace) => (
        <li key={marketplace.name} className={`min-w-0 ${className}`}>
          <button
            type="button"
            data-plugin-marketplace={marketplace.name}
            onClick={() => open({ marketplace: marketplace.name })}
            className="flex w-full min-w-0 items-center gap-3 rounded-md py-2 text-start text-sm text-foreground hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted"
            >
              <LaptopIcon className="size-4 text-muted-foreground" />
            </span>
            <span dir="auto" className="min-w-0 flex-1 truncate">
              {marketplace.name}
            </span>
            <span className="shrink-0 pe-1 text-xs text-muted-foreground">{marketplace.count}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface ListProps {
  readonly environmentId: EnvironmentId;
  readonly search: PluginsSearch;
  readonly installed: ReadonlySet<string>;
  readonly showAgents: boolean;
  readonly onOpen: (item: PluginItem) => void;
}

/** A list in full: 60 rows, then "Show more". */
function Results({
  environmentId,
  search,
  title,
  installed,
  showAgents,
  onOpen,
}: ListProps & { readonly title: string }) {
  const gt = useGT();
  const m = useMessages();
  const key = pluginListKey(search);
  // Pages loaded per list, so coming back to one finds as many rows.
  const [pageCounts, setPageCounts] = useState<Readonly<Record<string, number>>>({});
  const pageCount = pageCounts[key] ?? 1;
  const query = usePluginSearchPages(environmentId, search, pageCount);
  const [first] = query.pages;
  // The rows of the list before stay until this one has its first answer.
  const answer = useLastValue(first ? query.pages : null);
  const stale = !first && query.failure === null;
  const failedEmpty = !first && query.failure !== null;
  const pages = failedEmpty
    ? []
    : joinPluginPages((answer ?? []).flatMap((p) => (p ? [p.items] : []))).filter(
        (items) => items.length > 0,
      );
  const total = first?.total ?? null;
  const shown = pages.reduce((sum, items) => sum + items.length, 0);
  const more = first !== null && first !== undefined && pageCount * PLUGINS_PAGE_SIZE < first.total;
  const waiting = answer === null && query.isPending;
  const slow = useDelayedStatus(key, waiting ? "loading" : null, 300) !== null;
  const loading = waiting && slow;
  const registryQuery = registryQueryOf(search);
  return (
    <>
      <section data-plugin-results aria-busy={stale}>
        <div className="mb-1 flex min-h-9 flex-wrap items-baseline gap-x-3 pt-2">
          <h2 dir="auto" className="min-w-0 max-w-full truncate text-base font-semibold">
            {title}
          </h2>
          {total === null ? null : (
            <span className="text-xs text-muted-foreground">
              {gt`${plural(
                { count: total },
                { one: part`${{ count: total }} plugin`, other: part`${{ count: total }} plugins` },
              )}`}
            </span>
          )}
        </div>
        {pages.length > 0 ? (
          <ul className={PLUGIN_GRID_CLASS}>
            {pages.map((items) => (
              <PluginRows
                key={items[0]!.id}
                environmentId={environmentId}
                items={items}
                installed={installed}
                showAgents={showAgents}
                onOpen={onOpen}
              />
            ))}
          </ul>
        ) : null}
        {total === 0 ? (
          <Empty>
            {search.q === undefined
              ? gt`Nothing here yet.`
              : gt`Nothing found for “${{ query: search.q }}”.`}
          </Empty>
        ) : null}
        {loading ? <PluginRowSkeletons count={12} /> : null}
        {query.failure !== null ? (
          <div className="py-3">
            <Note
              action={
                <Button size="sm" variant="outline" onClick={query.retry}>
                  {gt`Retry`}
                </Button>
              }
            >
              {gt`Couldn't load the plugins.`}{" "}
              <bdi>{formatEnvironmentQueryError(query.failure, m)}</bdi>
            </Note>
          </div>
        ) : null}
        {more && shown > 0 ? (
          <div className="flex justify-center pt-4">
            <Button
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={query.isPending}
              onClick={() => setPageCounts({ ...pageCounts, [key]: pageCount + 1 })}
            >
              {gt`Show more`}
            </Button>
          </div>
        ) : null}
      </section>
      {registryQuery === null ? null : (
        <RegistryResults
          environmentId={environmentId}
          query={registryQuery}
          installed={installed}
          onOpen={onOpen}
        />
      )}
    </>
  );
}

/** `value` once it has stayed the same for a moment; null before the first. */
function useSettled(value: string, delayMs: number): string | null {
  const [settled, setSettled] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer, restarted while typing goes on
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/** Servers of the open MCP registry under the results, on their own time. */
function RegistryResults({
  environmentId,
  query,
  installed,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly query: string;
  readonly installed: ReadonlySet<string>;
  readonly onOpen: (item: PluginItem) => void;
}) {
  const settled = useSettled(query, TYPE_DELAY_MS);
  return settled === null ? null : (
    <RegistryList
      environmentId={environmentId}
      query={settled}
      installed={installed}
      onOpen={onOpen}
    />
  );
}

function RegistryList({
  environmentId,
  query,
  installed,
  onOpen,
}: Parameters<typeof RegistryResults>[0]) {
  const gt = useGT();
  const [state, setState] = useState<{
    readonly query: string;
    readonly cursors: ReadonlyArray<string>;
    readonly expanded: boolean;
  }>({ query, cursors: [], expanded: false });
  if (state.query !== query) setState({ query, cursors: [], expanded: false });
  const { cursors, expanded } =
    state.query === query ? state : { cursors: [] as ReadonlyArray<string>, expanded: false };
  const atoms = [undefined, ...cursors].map((cursor) =>
    pluginsEnvironment.registrySearch({
      environmentId,
      input: {
        query,
        ...(cursor === undefined ? {} : { cursor }),
      } satisfies PluginsRegistrySearchInput,
    }),
  );
  const result = useQueryPages(atoms);
  const [first] = result.pages;
  const answer = useLastValue(first ? result.pages : null);
  const failedEmpty = !first && result.failure !== null;
  const loaded = failedEmpty ? [] : (answer ?? []).flatMap((p) => (p ? [p] : []));
  const items = joinPluginPages([loaded.flatMap((p) => p.items)])[0] ?? [];
  const visible = expanded ? items : items.slice(0, REGISTRY_FIRST);
  const nextCursor = loaded.at(-1)?.nextCursor;
  const more = (!expanded && items.length > REGISTRY_FIRST) || nextCursor !== undefined;
  // Icons are asked for a page at a time, and the registry's pages are longer than ours.
  const groups = Array.from({ length: Math.ceil(visible.length / PLUGINS_PAGE_SIZE) }, (_, index) =>
    visible.slice(index * PLUGINS_PAGE_SIZE, (index + 1) * PLUGINS_PAGE_SIZE),
  );
  const waiting = answer === null && result.isPending;
  const slow = useDelayedStatus(query, waiting ? "loading" : null, 300) !== null;
  const loading = waiting && slow;
  const showMore = () => {
    if (!expanded && items.length > REGISTRY_FIRST) {
      setState({ query, cursors, expanded: true });
    } else if (nextCursor !== undefined) {
      setState({ query, cursors: [...cursors, nextCursor], expanded: true });
    }
  };
  return (
    <section data-plugin-registry aria-busy={!first && result.failure === null}>
      <SectionHeading title={gt`MCP servers from the open registry`} />
      <p className="mb-1 text-sm text-muted-foreground">
        {gt`Anyone can publish there. Every agent on this computer gets a server you add.`}
      </p>
      {loaded[0]?.state === "saved" ? (
        <p className="text-sm text-muted-foreground">{gt`Saved answer from earlier.`}</p>
      ) : null}
      {visible.length > 0 ? (
        <ul className={PLUGIN_GRID_CLASS}>
          {groups.map((group) => (
            <PluginRows
              key={group[0]!.id}
              environmentId={environmentId}
              items={group}
              installed={installed}
              showAgents={false}
              onOpen={onOpen}
            />
          ))}
        </ul>
      ) : null}
      {first && items.length === 0 ? (
        <Empty>{gt`No server in the registry has that name.`}</Empty>
      ) : null}
      {loading ? <PluginRowSkeletons count={4} /> : null}
      {result.failure !== null ? (
        <div className="py-3">
          <Note
            action={
              <Button size="sm" variant="outline" onClick={result.retry}>
                {gt`Retry`}
              </Button>
            }
          >
            {gt`The MCP registry can't be reached.`}
          </Note>
        </div>
      ) : null}
      {more && visible.length > 0 ? (
        <div className="flex justify-center pt-4">
          <Button
            variant="outline"
            className="pointer-coarse:h-11"
            disabled={result.isPending}
            aria-label={gt`Show more MCP servers`}
            onClick={showMore}
          >
            {gt`Show more`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
