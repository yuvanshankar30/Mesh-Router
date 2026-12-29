import type { ThreadListDot } from "./threadListNesting";

const WORKING_RING_CLASS_NAME = "border-[1.5px] border-adaptive-sky-600-400 bg-transparent";

export function threadListStatusDotClassName(
  dot: ThreadListDot,
  unreadClassName = "bg-adaptive-sky-600-400",
): string {
  if (dot === "working") return WORKING_RING_CLASS_NAME;
  if (dot === "unread") return unreadClassName;
  return dot === "attention" ? "bg-warning-foreground" : "bg-danger-foreground";
}
