import {
  resolveThreadConnectionStatus,
  threadRuntimeCanArchive,
  type EnvironmentThreadShell,
} from "@meshrouter/client-runtime/state/models";
import type { ThreadListStatus } from "@meshrouter/client-runtime/state/thread-list";
import { msg } from "gt-react-native";

/** Stopping a chat also stops the helpers it started, so the confirm box says so. */
export const THREAD_ROW_STOP_MESSAGE = msg`This chat's reply and its commands stop, and so do any helpers it started.`;

export function canStopThreadFromList(
  thread: Parameters<typeof resolveThreadConnectionStatus>[0] &
    Pick<EnvironmentThreadShell, "runtime">,
  status: ThreadListStatus,
  canOperateThread: boolean,
): boolean {
  if (!canOperateThread) return false;
  if (status === "working" || status === "preparing") return true;
  // A request or a wait on helpers can cover a live run. It can also cover an offline computer.
  return !threadRuntimeCanArchive(thread.runtime) && resolveThreadConnectionStatus(thread) === null;
}
