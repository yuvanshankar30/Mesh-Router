import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-list";
import { msg } from "gt-react-native";

export const THREAD_ROW_STATUS_WORDS = {
  approval: msg({ context: "thread status, waiting for approval" })`Approval`,
  input: msg({ context: "thread status, waiting for user input" })`Input`,
  limited: msg({ context: "thread status, usage limit reached" })`Limited`,
  failed: msg({ context: "thread status" })`Failed`,
} as const;

export function threadRowStatusWord(status: ThreadListStatus) {
  switch (status) {
    case "approval":
    case "input":
    case "limited":
    case "failed":
      return THREAD_ROW_STATUS_WORDS[status];
    default:
      return null;
  }
}
