import { useState } from "react";

interface Answer<A> {
  /** What was asked, for a caller that reads more of the same answer. */
  readonly key: string;
  readonly value: A;
}

/**
 * The last answer while a new search or filter still waits for its first one, so its rows do not
 * blink away. Another `scope` starts empty. Pass a `value` that is the same object until it changes.
 */
export function useHeldAnswer<A>(
  scope: string,
  waiting: boolean,
  key: string,
  value: A,
): Answer<A> & { readonly held: boolean } {
  const [last, setLast] = useState<(Answer<A> & { readonly scope: string }) | null>(null);
  if (!waiting && (last?.scope !== scope || last.key !== key || last.value !== value))
    setLast({ scope, key, value });
  return waiting && last?.scope === scope
    ? { key: last.key, value: last.value, held: true }
    : { key, value, held: false };
}
