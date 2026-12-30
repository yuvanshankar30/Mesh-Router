import { useState } from "react";

/** A pull spinner that shows only for the person's own pull, not for a background re-read. */
export function usePulledRefreshing(pending: boolean, refresh: () => void) {
  const [pulled, setPulled] = useState(false);
  if (pulled && !pending) setPulled(false);
  return {
    refreshing: pulled && pending,
    onRefresh: () => {
      setPulled(true);
      refresh();
    },
  };
}
