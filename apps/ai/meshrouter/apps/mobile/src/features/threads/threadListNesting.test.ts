import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";
import type { ThreadListRowItem } from "./threadList";
import {
  nestThreadListRows,
  threadListDot,
  threadListDotLabel,
  threadListItemsAreEqual,
  threadListRowAccessibilityValue,
} from "./threadListNesting";

const environmentId = EnvironmentId.make("env");
const shell = (id: string) =>
  presentThreadShell(environmentId, makeRawThreadShell({ id: ThreadId.make(id), title: id }));

const row = (
  thread: EnvironmentThreadShell,
  variant: "card" | "folder",
  pinned = false,
): ThreadListRowItem => ({
  type: "list-thread",
  key: `list-thread:env:${thread.id}`,
  item: { thread, variant, pinned, snoozed: false, wokeAt: null, isLast: false },
  snoozeWakeLabelText: undefined,
  timeLabel: "",
  showTrailingDivider: false,
  hasQueuedMessages: false,
  reorderSupported: false,
  canMoveUp: false,
  canMoveDown: false,
});

const folder: ThreadListRowItem = {
  type: "list-project-folder",
  key: "list-project-folder:p",
  folderKey: "p",
  collapsed: false,
  hiddenCount: 0,
  dot: null,
  disabled: false,
};

const nest = (
  items: ThreadListRowItem[],
  children: Record<string, EnvironmentThreadShell[]>,
  collapsed: string[] = [],
  selected: string | null = null,
  mode: "folders" | "recent" = "folders",
  pinnedEndIndex = items.filter((item) => item.type === "list-thread" && item.item.pinned).length,
) =>
  nestThreadListRows({
    mode,
    pinnedEndIndex,
    items,
    delegatedChildren: new Map(Object.entries(children)),
    collapsedKeys: new Set(collapsed),
    queuedThreadKeys: new Set(),
    selectedThreadKey: selected,
  });

const describeRows = (rows: ThreadListRowItem[]) =>
  rows.map((entry) =>
    entry.type === "list-thread"
      ? `${entry.item.thread.id}:${entry.depth ?? 0}:${entry.item.variant}`
      : entry.type,
  );

describe("nestThreadListRows", () => {
  const parent = row(shell("a"), "folder");

  it("lists sub-chats under their parent in order, four levels deep", () => {
    const rows = nest([folder, parent], {
      "env:a": [shell("b"), shell("g")],
      "env:b": [shell("c")],
      "env:c": [shell("d")],
      "env:d": [shell("e")],
      "env:e": [shell("f")],
    });
    expect(describeRows(rows)).toEqual([
      "list-project-folder",
      "a:0:folder",
      "b:1:folder",
      "c:2:folder",
      "d:3:folder",
      "e:4:folder",
      "g:1:folder",
    ]);
  });

  it("hides folded sub-chats and survives a cycle", () => {
    const children = { "env:a": [shell("b")], "env:b": [shell("a")] };
    expect(describeRows(nest([folder, parent], children))).toEqual([
      "list-project-folder",
      "a:0:folder",
      "b:1:folder",
    ]);
    const folded = nest([folder, parent], children, ["thread:env:a"]);
    expect(describeRows(folded)).toEqual(["list-project-folder", "a:0:folder"]);
    expect(folded[1]).toMatchObject({ nestedCollapsed: true });
  });

  it("starts finished sub-chats folded, and a tap opens them", () => {
    const children = { "env:a": [{ ...shell("b"), settledOverride: "settled" as const }] };
    const folded = nest([folder, parent], children);
    expect(describeRows(folded)).toEqual(["list-project-folder", "a:0:folder"]);
    expect(folded[1]).toMatchObject({ nestedCollapsed: true, nestedFoldKey: "thread-open:env:a" });
    expect(describeRows(nest([folder, parent], children, ["thread-open:env:a"]))).toEqual([
      "list-project-folder",
      "a:0:folder",
      "b:1:folder",
    ]);
  });

  it("heads pinned rows, and folding keeps only the open one", () => {
    const items = [row(shell("p"), "card", true), row(shell("q"), "card", true), folder, parent];
    expect(describeRows(nest(items, {}))).toEqual([
      "list-pinned-header",
      "p:0:folder",
      "q:0:folder",
      "list-project-folder",
      "a:0:folder",
    ]);
    expect(describeRows(nest(items, {}, ["section:pinned"], "env:q"))).toEqual([
      "list-pinned-header",
      "q:0:folder",
      "list-project-folder",
      "a:0:folder",
    ]);
  });

  describe("in the phone's flat list", () => {
    const recent = (
      items: ThreadListRowItem[],
      children: Record<string, EnvironmentThreadShell[]> = {},
      collapsed: string[] = [],
      pinnedEndIndex?: number,
    ) => nest(items, children, collapsed, null, "recent", pinnedEndIndex);
    const pinned = row(shell("p"), "card", true);
    const active = row(shell("q"), "card");
    const unsent = { type: "list-pending", key: "list-pending:u" } as ThreadListRowItem;
    const settled = {
      type: "list-settled-shelf",
      key: "settled-shelf-header",
    } as unknown as ThreadListRowItem;

    it("heads Pinned and Recent, with unsent chats above both and the order untouched", () => {
      const rows = recent([unsent, pinned, active, row(shell("a"), "card"), settled]);
      expect(describeRows(rows)).toEqual([
        "list-pending",
        "list-pinned-header",
        "p:0:card",
        "list-recent-header",
        "q:0:card",
        "a:0:card",
        "list-settled-shelf",
      ]);
      expect(describeRows(recent([unsent, active]))).toEqual([
        "list-pending",
        "list-recent-header",
        "q:0:card",
      ]);
      expect(describeRows(recent([pinned, settled]))).toEqual([
        "list-pinned-header",
        "p:0:card",
        "list-settled-shelf",
      ]);
      expect(describeRows(recent([pinned, active], {}, ["section:pinned"]))).toEqual([
        "list-pinned-header",
        "list-recent-header",
        "q:0:card",
      ]);
    });

    it("keeps an unpinned member of a pinned group under Pinned", () => {
      const group = (section: "pinned" | "active") =>
        ({
          type: "list-group",
          key: `list-group:${section}`,
          heading: { section },
        }) as unknown as ThreadListRowItem;
      const member = (thread: EnvironmentThreadShell, isPinned: boolean) => {
        const item = row(thread, "card", isPinned) as Extract<
          ThreadListRowItem,
          { type: "list-thread" }
        >;
        return { ...item, item: { ...item.item, outline: { color: "violet" } } } as never;
      };
      const rows = recent(
        [
          group("pinned"),
          member(shell("p"), true),
          member(shell("m"), false),
          group("active"),
          member(shell("n"), false),
          active,
        ],
        {},
        [],
        2,
      );
      expect(describeRows(rows)).toEqual([
        "list-pinned-header",
        "list-group",
        "p:1:card",
        "m:1:card",
        "list-recent-header",
        "list-group",
        "n:1:card",
        "q:0:card",
      ]);
    });

    it("lists sub-chats under their parent", () => {
      const rows = recent([active], { "env:q": [shell("b")] });
      expect(describeRows(rows)).toEqual(["list-recent-header", "q:0:card", "b:1:folder"]);
      expect(rows[1]).toMatchObject({ nestedCollapsed: false });
      expect(rows[2]).toMatchObject({ subchat: true });
    });
  });

  it("rerenders a row whose fold or time changes", () => {
    expect(threadListItemsAreEqual(parent, parent)).toBe(true);
    expect(threadListItemsAreEqual(parent, { ...parent, nestedCollapsed: true } as never)).toBe(
      false,
    );
    expect(threadListItemsAreEqual(parent, { ...parent, elapsedLabel: "2h" } as never)).toBe(false);
  });
});

describe("threadListDot", () => {
  const dot = (status: Parameters<typeof threadListDot>[0]["status"], unread = false) =>
    threadListDot({ status, unread, woke: false, pendingSync: false });

  it("picks the dot from the row status", () => {
    expect([dot("approval"), dot("input"), dot("limited")]).toEqual([
      "attention",
      "attention",
      "attention",
    ]);
    expect([dot("failed"), dot("working"), dot("waiting")]).toEqual([
      "failed",
      "working",
      "working",
    ]);
    expect([dot("ready", true), dot("ready"), dot("offline")]).toEqual(["unread", null, null]);
  });
});

describe("row accessibility", () => {
  it("names each status dot", () => {
    expect(
      (["attention", "failed", "unread", "working"] as const).map((dot) => threadListDotLabel(dot)),
    ).toEqual(["Needs you", "Failed", "Unread", "Working"]);
  });

  it("reads the dot, the agent count and the tokens as the row's value", () => {
    expect(threadListRowAccessibilityValue({ dot: "working", subagents: 2, tokens: "12k" })).toBe(
      "Working, 2 subagents running, 12k tokens used",
    );
    expect(threadListRowAccessibilityValue({ dot: null, subagents: 1, tokens: null })).toBe(
      "1 subagent running",
    );
    expect(
      threadListRowAccessibilityValue({ dot: null, subagents: 0, tokens: null }),
    ).toBeUndefined();
  });
});
