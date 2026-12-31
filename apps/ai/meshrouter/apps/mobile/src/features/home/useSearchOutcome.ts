import { useState } from "react";

import { useDelayedStatus } from "../../lib/useDelayedStatus";

/** Shorter searches go straight to what they found. */
const SEARCHING_SHOW_DELAY_MS = 300;

interface SearchOutcome {
  readonly kind: "failed" | "none";
  readonly query: string;
}

/**
 * What an empty list of search results says: nothing for a moment, then that it is searching, then
 * how the search ended. The last ending stays while the next key's search is still quick, so the
 * text does not change with every key.
 */
export function useSearchOutcome(search: {
  /** Empty while nobody searches. */
  readonly query: string;
  readonly isPending: boolean;
  readonly failed: boolean;
  /** Whether the list has no rows. With rows the search did find something, so nothing is said. */
  readonly empty: boolean;
}): SearchOutcome | "searching" | null {
  const active = search.query !== "";
  const searching = useDelayedStatus(
    active ? "search" : "idle",
    active && search.isPending ? true : null,
    SEARCHING_SHOW_DELAY_MS,
  );
  const [last, setLast] = useState<SearchOutcome | null>(null);
  const kind = search.failed ? "failed" : "none";
  if (!active) {
    if (last !== null) setLast(null);
    return null;
  }
  if (!search.empty) {
    if (!search.isPending && last !== null) setLast(null);
    return null;
  }
  if (!search.isPending && (last?.kind !== kind || last.query !== search.query))
    setLast({ kind, query: search.query });
  if (searching !== null) return "searching";
  return search.isPending ? last : { kind, query: search.query };
}
