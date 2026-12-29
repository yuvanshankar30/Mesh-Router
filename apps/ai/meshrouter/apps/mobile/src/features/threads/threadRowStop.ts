import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-list";

export function canStopThreadFromList(
  status: ThreadListStatus,
  canOperateThread: boolean,
): boolean {
  return canOperateThread && (status === "working" || status === "preparing");
}
