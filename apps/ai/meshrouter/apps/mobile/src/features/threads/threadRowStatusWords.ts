import type { ThreadListStatus } from "@meshrouter/client-runtime/state/thread-list";
import { msg } from "gt-react-native";

export const THREAD_ROW_STATUS_WORDS = {
  approval: msg({ context: "thread status, waiting for approval" })`Approval`,
  input: msg({ context: "thread status, waiting for user input" })`Input`,
  action: msg({
    context: "thread status, the agent waits until the user does something outside the thread",
  })`Needs you`,
  request: msg({ context: "thread status, a guest request is waiting" })`Request`,
  limited: msg({ context: "thread status, usage limit reached" })`Limited`,
  failed: msg({ context: "thread status" })`Failed`,
} as const;

/** The words that start a phone row's second line, where there is room for a whole phrase. */
export const SESSION_ROW_WORDS = {
  connecting: msg({ context: "connection status" })`Connecting`,
  reconnecting: msg({ context: "connection status" })`Reconnecting`,
  offline: msg({ context: "connection status" })`Offline`,
  approval: msg({ context: "chat row, the agent waits for approval" })`Needs approval`,
  input: msg({ context: "chat row, the agent asked the user something" })`Has a question`,
  action: THREAD_ROW_STATUS_WORDS.action,
  request: msg({ context: "chat row, a guest asked for access" })`Guest request`,
  preparing: msg({ context: "thread status, its workspace is being set up" })`Setting up`,
  working: msg({ context: "thread status" })`Working`,
  waiting: msg({ context: "thread status" })`Waiting`,
  failed: THREAD_ROW_STATUS_WORDS.failed,
  limited: msg({ context: "chat row, a usage limit stopped the agent" })`Limit reached`,
  done: msg({ context: "thread status, turn finished" })`Done`,
  woke: msg({ context: "thread came back from snooze" })`Woke`,
  unsent: msg({ context: "chat row, not sent yet" })`Sends on reconnect`,
  draft: msg({ context: "chat row, a new chat not sent yet" })`Draft`,
} as const satisfies Record<Exclude<ThreadListStatus, "ready">, unknown> & Record<string, unknown>;

export function threadRowStatusWord(status: ThreadListStatus) {
  switch (status) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "limited":
    case "failed":
      return THREAD_ROW_STATUS_WORDS[status];
    default:
      return null;
  }
}
