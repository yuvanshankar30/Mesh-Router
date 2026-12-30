import type { ThreadListDot } from "./threadListNesting";

const DOT_CLASS_NAME: Record<ThreadListDot, string> = {
  attention: "bg-status-waiting-dot",
  failed: "bg-status-failed",
  unread: "bg-status-done",
  // Hollow, so work still going differs from a finished chat without its colour.
  working: "border-[1.5px] border-status-running bg-transparent",
};

export function threadListStatusDotClassName(dot: ThreadListDot): string {
  return DOT_CLASS_NAME[dot];
}
