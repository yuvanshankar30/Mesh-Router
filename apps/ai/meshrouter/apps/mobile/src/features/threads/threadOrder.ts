import * as ThreadOrder from "@meshrouter/client-runtime/state/thread-order";

import { mSource } from "gt-react-native";

export {
  computeThreadMoveAvailability,
  createPendingThreadOrder,
  createThreadMovePlanner,
  reconcilePendingThreadOrder,
  threadDropLifecycle,
  threadOrderAfterMove,
  type OrderRow,
  type PendingThreadOrder,
  type ThreadDragSection,
  type ThreadMoveDestination,
} from "@meshrouter/client-runtime/state/thread-order";

export function threadDragAction(
  source: ThreadOrder.ThreadDragSection,
  destination: ThreadOrder.ThreadDragSection,
  resolve = mSource,
) {
  return ThreadOrder.threadDragAction(source, destination, resolve);
}

/** An empty group has nothing to arrange, so the sheet leaves its heading out. */
export function showsArrangementSection(
  section: "pinned" | "active" | "snoozed" | "settled",
  count: number,
): boolean {
  return count > 0 || section === "active" || section === "settled";
}

/**
 * Where a chat dropped on a row goes. With nothing pinned the list starts with the Active heading:
 * its upper half then stands for the Pinned heading that is left out.
 */
export function arrangementDropSection<Section extends string>(
  row: {
    readonly section: Section;
    readonly thread?: unknown;
    readonly offset: number;
    readonly height: number;
  },
  y: number,
): Section | "pinned" {
  return row.section === "active" &&
    row.thread === undefined &&
    row.offset === 0 &&
    y < row.height / 2
    ? "pinned"
    : row.section;
}
