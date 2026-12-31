import type { PluginsPageProps, PluginsSearch } from "./pluginsSearch";

/** The front page, the results and every "Show all" list. Piece "library" builds it. */
export function PluginLibrary(
  _props: PluginsPageProps & {
    readonly search: PluginsSearch;
    /** Changes the query or a filter without a new step for Back. */
    readonly replace: (next: Omit<PluginsSearch, "env">) => void;
  },
) {
  return null;
}
