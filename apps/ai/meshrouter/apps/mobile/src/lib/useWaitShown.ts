import { useDelayedStatus } from "./useDelayedStatus";

/** Shorter waits pass without a spinner. */
const WAIT_SHOW_DELAY_MS = 300;

/** True once a wait has lasted long enough to show. */
export function useWaitShown(waiting = true): boolean {
  return useDelayedStatus("wait", waiting ? true : null, WAIT_SHOW_DELAY_MS) !== null && waiting;
}
