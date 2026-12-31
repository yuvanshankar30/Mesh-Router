import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@meshrouter/contracts/ipc";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it("leads the thread menu with Stop agent while the thread is running", () => {
    const items = buildThreadActionMenuItems({ ...baseState, isRunning: true });
    expect(items[0]?.id).toBe("stop");
    expect(items[0]?.label).toBe("Stop agent");
  });

  it("leaves Stop agent out while the thread is idle", () => {
    const items = buildThreadActionMenuItems(baseState);
    expect(items.some((item) => item.id === "stop")).toBe(false);
  });

  it("locks Stop agent without permission to operate", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canOperate: false,
    });
    expect(items.find((item) => item.id === "stop")?.disabled).toBe(true);
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it("keeps guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "organize",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });

  it("leads the sidebar menu with Stop agent only while the thread is running", () => {
    const state = {
      ...baseState,
      grouped: false,
      confirmsDelete: true,
    };
    const running = buildSidebarThreadMenuItems({ ...state, isRunning: true });
    expect(running[0]?.id).toBe("stop");
    expect(running[0]?.label).toBe("Stop agent");
    const idle = buildSidebarThreadMenuItems(state);
    expect(idle.some((item) => item.id === "stop")).toBe(false);
  });

  it("locks Stop agent in the sidebar menu without permission to operate", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      isRunning: true,
      canOperate: false,
      grouped: false,
      confirmsDelete: true,
    });
    expect(items.find((item) => item.id === "stop")?.disabled).toBe(true);
  });
});
