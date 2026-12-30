import {
  threadListRowsAreEqual,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { msg, mSource, part, plural } from "gt-react-native";
import type { MessageResolver } from "../../i18n/messages";

import { scopedThreadKey } from "../../lib/scopedEntities";
import type { ThreadListRowItem, ThreadListThreadItem } from "./threadList";

/** Fold keys share the collapsed project folders preference; project keys never look like these. */
export const PINNED_SECTION_FOLD_KEY = "section:pinned";
/**
 * Sub-chats start open while one is still going, and folded once all are settled. The saved keys
 * only mark a change from that start, so each start has its own key.
 */
const threadFoldKey = (threadKey: string, startsFolded: boolean) =>
  `${startsFolded ? "thread-open" : "thread"}:${threadKey}`;

const MAX_NESTED_DEPTH = 4;

export type ThreadListDot = "attention" | "failed" | "unread" | "working";

/** The dot a one-line row shows for its status, or null for an idle, read thread. */
export function threadListDot(input: {
  readonly status: ThreadListStatus;
  readonly unread: boolean;
  readonly woke: boolean;
  readonly pendingSync: boolean;
}): ThreadListDot | null {
  if (input.pendingSync) return null;
  switch (input.status) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "limited":
      return "attention";
    case "failed":
      return "failed";
    case "working":
    case "preparing":
    case "waiting":
      return "working";
    case "ready":
      return input.unread || input.woke ? "unread" : null;
    default:
      return null;
  }
}

const DOT_LABEL = {
  attention: msg("Needs you"),
  failed: msg({ context: "thread status" })`Failed`,
  unread: msg({ context: "thread has a reply not yet read" })`Unread`,
  working: msg({ context: "thread status" })`Working`,
} as const;

/** What a status dot's colour says, for VoiceOver. */
export function threadListDotLabel(dot: ThreadListDot, resolve: MessageResolver = mSource): string {
  return resolve(DOT_LABEL[dot]);
}

/** What a row shows only as a dot or a number, read after its label. */
export function threadListRowAccessibilityValue(
  input: {
    readonly dot: ThreadListDot | null;
    readonly subagents: number;
    readonly tokens: string | null;
  },
  resolve: MessageResolver = mSource,
): string | undefined {
  const { subagents: count, tokens } = input;
  const value = [
    input.dot === null ? null : threadListDotLabel(input.dot, resolve),
    count > 0
      ? resolve(
          msg`${plural(
            { count },
            {
              one: part`${{ count }} subagent running`,
              other: part`${{ count }} subagents running`,
            },
          )}`,
        )
      : null,
    tokens === null ? null : resolve(msg`${{ tokens }} tokens used`),
  ]
    .filter(Boolean)
    .join(", ");
  return value || undefined;
}

/**
 * Adds the Pinned heading and lists delegated sub-chats under their parents. In "folders", the
 * list with project folders, pinned rows become one-line rows. In "recent", the phone's flat
 * list, a Recent heading starts the other active threads.
 */
export function nestThreadListRows(input: {
  readonly mode: "folders" | "recent";
  /** How many thread rows, from the first, are pinned or came along with a pinned group. */
  readonly pinnedEndIndex: number;
  readonly items: ReadonlyArray<ThreadListRowItem>;
  readonly delegatedChildren: ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>>;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly selectedThreadKey: string | null;
}): ThreadListRowItem[] {
  const keyOf = (thread: EnvironmentThreadShell) =>
    scopedThreadKey(thread.environmentId, thread.id);
  // Every thread listed once, which also stops a cycle of parents.
  const listed = new Set(
    input.items.flatMap((item) => (item.type === "list-thread" ? [keyOf(item.item.thread)] : [])),
  );
  const out: ThreadListRowItem[] = [];
  const push = (row: ThreadListThreadItem, depth: number, subchat = false) => {
    const key = keyOf(row.item.thread);
    const children =
      depth < MAX_NESTED_DEPTH
        ? (input.delegatedChildren.get(key) ?? []).filter((child) => !listed.has(keyOf(child)))
        : [];
    const startsFolded = children.every((child) => child.settledOverride === "settled");
    const foldKey = threadFoldKey(key, startsFolded);
    const collapsed = input.collapsedKeys.has(foldKey) !== startsFolded;
    out.push({
      ...row,
      ...(depth > 0 ? { depth } : {}),
      ...(subchat ? { subchat } : {}),
      ...(children.length > 0 ? { nestedCollapsed: collapsed, nestedFoldKey: foldKey } : {}),
    });
    if (children.length === 0 || collapsed) return;
    for (const child of children) {
      const childKey = keyOf(child);
      if (listed.has(childKey)) continue;
      listed.add(childKey);
      push(
        {
          type: "list-thread",
          key: `list-thread:${childKey}`,
          item: {
            thread: child,
            variant: "folder",
            snoozed: false,
            pinned: false,
            wokeAt: null,
            isLast: false,
          },
          snoozeWakeLabelText: undefined,
          timeLabel: "",
          showTrailingDivider: false,
          hasQueuedMessages: input.queuedThreadKeys.has(childKey),
          reorderSupported: false,
          canMoveUp: false,
          canMoveDown: false,
        },
        depth + 1,
        true,
      );
    }
  };
  const flat = input.mode === "recent";
  let threadRows = 0;
  let inShelves = false;
  let pinnedHeading = false;
  let recentHeading = false;
  const pinnedCollapsed = input.collapsedKeys.has(PINNED_SECTION_FOLD_KEY);
  for (const item of input.items) {
    const inPinned =
      item.type === "list-group"
        ? item.heading.section === "pinned"
        : item.type === "list-thread" && threadRows < input.pinnedEndIndex;
    if (item.type === "list-thread") threadRows += 1;
    else if (item.type !== "list-group" && item.type !== "list-pending") inShelves = true;
    if (!inPinned) {
      if (flat && !recentHeading && !inShelves && item.type !== "list-pending") {
        recentHeading = true;
        out.push({ type: "list-recent-header", key: "list-recent-header" });
      }
      if (item.type === "list-thread") push(item, flat && item.item.outline !== undefined ? 1 : 0);
      else out.push(item);
      continue;
    }
    if (!pinnedHeading) {
      pinnedHeading = true;
      out.push({
        type: "list-pinned-header",
        key: "list-pinned-header",
        collapsed: pinnedCollapsed,
      });
    }
    // Like a closed folder, a folded Pinned keeps the open thread.
    if (
      pinnedCollapsed &&
      (item.type !== "list-thread" || keyOf(item.item.thread) !== input.selectedThreadKey)
    ) {
      continue;
    }
    if (item.type !== "list-thread") {
      out.push(item);
      continue;
    }
    push(
      flat ? item : { ...item, item: { ...item.item, variant: "folder", outline: undefined } },
      item.item.outline !== undefined ? 1 : 0,
    );
  }
  return out;
}

export function threadListItemsAreEqual(
  previous: ThreadListRowItem,
  item: ThreadListRowItem,
): boolean {
  if (item.type === "list-pinned-header") {
    return previous.type === "list-pinned-header" && previous.collapsed === item.collapsed;
  }
  if (item.type === "list-recent-header") return previous.type === "list-recent-header";
  if (previous.type === "list-pinned-header" || previous.type === "list-recent-header") {
    return false;
  }
  if (
    item.type === "list-thread" &&
    previous.type === "list-thread" &&
    (previous.depth !== item.depth ||
      previous.subchat !== item.subchat ||
      previous.elapsedLabel !== item.elapsedLabel ||
      previous.nestedCollapsed !== item.nestedCollapsed ||
      previous.nestedFoldKey !== item.nestedFoldKey)
  ) {
    return false;
  }
  return threadListRowsAreEqual(previous, item);
}
