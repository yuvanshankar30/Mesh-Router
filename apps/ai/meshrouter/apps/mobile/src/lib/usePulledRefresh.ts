import { useState } from "react";

/** What a list's refresh control shows: the refresh a pull asked for, not those a list makes by itself. */
export function usePulledRefresh(pending: boolean, refresh: () => void) {
  const [pulled, setPulled] = useState(false);
  if (pulled && !pending) setPulled(false);
  return {
    refreshing: pulled && pending,
    onRefresh: () => {
      refresh();
      setPulled(true);
    },
  };
}
