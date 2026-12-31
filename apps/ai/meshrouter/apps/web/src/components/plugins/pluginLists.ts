import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import {
  type InstalledPlugin,
  PLUGINS_PAGE_SIZE,
  type PluginItem,
  type PluginSectionId,
  type PluginsSearchInput,
} from "@meshrouter/contracts/plugins";
import { isProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useContext, useState } from "react";

import { useDelayedStatus } from "../../hooks/useDelayedStatus";
import { pluginsEnvironment } from "../../state/plugins";
import { useEnvironmentQuery } from "../../state/query";
import type { PluginsSearch } from "./pluginsSearch";

const SECTION_VIEWS: ReadonlySet<unknown> = new Set([
  "popular",
  "workflows",
  "featured",
  "updated",
]);

function isPluginSection(view: PluginsSearch["view"]): view is PluginSectionId {
  return SECTION_VIEWS.has(view);
}

/** Which list the address names, whatever is open over it: rows loaded and scroll place follow it. */
export function pluginListKey(search: PluginsSearch): string {
  return JSON.stringify([
    search.view === "installed" ? null : (search.view ?? null),
    search.q ?? null,
    search.kind ?? null,
    search.category ?? null,
    search.marketplace ?? null,
    search.agent ?? null,
    search.order ?? null,
  ]);
}

/** Whether the address shows rows from a search, not the front page or a page of tiles. */
export function showsPluginResults(search: PluginsSearch): boolean {
  return (
    search.q !== undefined ||
    search.view === "all" ||
    isPluginSection(search.view) ||
    search.category !== undefined ||
    search.marketplace !== undefined ||
    search.agent !== undefined ||
    search.order !== undefined
  );
}

const REGISTRY_QUERY_MIN = 3;

/**
 * What to ask the open MCP registry for, or null when not to: it holds only servers, which have
 * no category, marketplace or agent, and a shorter query would match most of it.
 */
export function registryQueryOf(search: PluginsSearch): string | null {
  const query = search.q?.trim() ?? "";
  const narrowed =
    search.kind === "skills" ||
    search.category !== undefined ||
    search.marketplace !== undefined ||
    search.agent !== undefined;
  return narrowed || query.length < REGISTRY_QUERY_MIN ? null : query;
}

export function pluginSearchInput(search: PluginsSearch, offset: number): PluginsSearchInput {
  return {
    ...(search.q === undefined ? {} : { query: search.q.trim() }),
    kind: search.kind ?? "all",
    ...(isPluginSection(search.view) ? { section: search.view } : {}),
    ...(search.category === undefined ? {} : { category: search.category }),
    ...(search.marketplace === undefined ? {} : { marketplace: search.marketplace }),
    ...(search.agent !== undefined && isProviderDriverKind(search.agent)
      ? { agent: search.agent }
      : {}),
    ...(search.order === undefined ? {} : { sort: search.order }),
    offset,
  };
}

/**
 * The pages without a row shown twice, still page by page so each one asks for its own icons. A
 * list that moved on between two requests can hand the same item to both.
 */
export function joinPluginPages(
  pages: ReadonlyArray<ReadonlyArray<PluginItem>>,
): ReadonlyArray<ReadonlyArray<PluginItem>> {
  const seen = new Set<string>();
  return pages.map((page) =>
    page.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }),
  );
}

/** Every id an installed plugin is known by: its library row and the agent's own name for it. */
export function installedPluginIds(
  installed: ReadonlyArray<Pick<InstalledPlugin, "itemId" | "pluginId">>,
): ReadonlySet<string> {
  return new Set(
    installed.flatMap(({ itemId, pluginId }) =>
      itemId === undefined ? [pluginId] : [itemId, pluginId],
    ),
  );
}

export function isPluginInstalled(
  item: Pick<PluginItem, "id" | "aliases">,
  ids: ReadonlySet<string>,
): boolean {
  return ids.has(item.id) || (item.aliases?.some((alias) => ids.has(alias)) ?? false);
}

const HOLD_MS = 300;

/**
 * Which list to draw while the one the address names has no answer yet: the one before, for a
 * moment, so a quick answer changes the page once and nothing goes blank. `late` once that moment
 * is over and there is still no answer.
 */
export function useHeldSearch(
  environmentId: EnvironmentId | null,
  search: PluginsSearch | null,
): { readonly shown: PluginsSearch | null; readonly late: boolean } {
  const input = environmentId === null || search === null ? null : { environmentId, search };
  const results = useEnvironmentQuery(
    input !== null && showsPluginResults(input.search)
      ? pluginsEnvironment.search({
          environmentId: input.environmentId,
          input: pluginSearchInput(input.search, 0),
        })
      : null,
  );
  const overview = useEnvironmentQuery(
    input !== null && !showsPluginResults(input.search)
      ? pluginsEnvironment.overview({
          environmentId: input.environmentId,
          input: { kind: input.search.kind ?? "all" },
        })
      : null,
  );
  const query = input !== null && showsPluginResults(input.search) ? results : overview;
  const key = input === null ? "" : `${input.environmentId} ${pluginListKey(input.search)}`;
  const waiting = input !== null && query.data === null && query.error === null;
  const late = useDelayedStatus(key, waiting ? "loading" : null, HOLD_MS) !== null && waiting;
  const [drawn, setDrawn] = useState<{
    readonly key: string;
    readonly environmentId: EnvironmentId;
    readonly search: PluginsSearch;
  } | null>(null);
  if (input !== null && (!waiting || late) && drawn?.key !== key) setDrawn({ key, ...input });
  const held = waiting && !late && drawn?.environmentId === environmentId ? drawn.search : null;
  return { shown: held ?? search, late };
}

/** The last value there was, so a list stays on screen while the next one loads. */
export function useLastValue<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}

/** Several queries of one kind as a list: a page each, however many there are. */
export function useQueryPages<A, E>(
  atoms: ReadonlyArray<Atom.Atom<AsyncResult.AsyncResult<A, E>>>,
) {
  const registry = useContext(RegistryContext);
  // The React Compiler keeps both of these until `atoms` or an answer changes, which callers
  // rely on: they hold the pages across renders.
  const results = useAtomValue(Atom.make((get) => atoms.map((atom) => get(atom))));
  const pages = results.map((result) => Option.getOrNull(AsyncResult.value(result)));
  const failed = results.find(AsyncResult.isFailure);
  return {
    pages,
    failure: failed?.cause ?? null,
    isPending: results.some((result) => result.waiting),
    retry: () => {
      for (const [index, atom] of atoms.entries()) {
        if (results[index]!._tag === "Failure") registry.refresh(atom);
      }
    },
  };
}

/** The first `pageCount` pages of the list the address names. */
export function usePluginSearchPages(
  environmentId: EnvironmentId,
  search: PluginsSearch,
  pageCount: number,
) {
  const atoms = Array.from({ length: pageCount }, (_, page) =>
    pluginsEnvironment.search({
      environmentId,
      input: pluginSearchInput(search, page * PLUGINS_PAGE_SIZE),
    }),
  );
  return useQueryPages(atoms);
}
