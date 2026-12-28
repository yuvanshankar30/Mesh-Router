import { describe, expect, it } from "vite-plus/test";

import {
  moveThreadDetailsBlock,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
} from "./threadDetailsItems";

describe("thread details items", () => {
  it.each([
    {
      legacy: true,
      items: { usage: false },
      usage: false,
      gitActions: true,
      repositories: true,
    },
    {
      legacy: false,
      items: { usage: true, retired: false, gitActions: false },
      usage: true,
      gitActions: false,
      repositories: false,
    },
  ])("resolves Usage from overrides and the retired Labs flag: %o", (row) => {
    const visibility = resolveThreadDetailsVisibility({
      threadDetailsItems: row.items,
      threadDetailsUsageEnabled: row.legacy,
    });
    expect(visibility.usage).toBe(row.usage);
    expect(visibility.context).toBe(true);
    expect(visibility.servers).toBe(true);
    expect(visibility.gitActions).toBe(row.gitActions);
    expect(visibility.branch).toBe(true);
    expect(visibility.changes).toBe(true);
    expect(visibility.repositories).toBe(row.repositories);
  });

  it.each([{}, { gitActions: false }, { gitActions: true, repositories: false }])(
    "keeps Repositories where it was when Git actions changes: %o",
    (items) => {
      const settings = { threadDetailsItems: items, threadDetailsUsageEnabled: false };
      const before = resolveThreadDetailsVisibility(settings);
      const gitActions = THREAD_DETAILS_ITEMS.find((item) => item.id === "gitActions")!;
      const after = resolveThreadDetailsVisibility({
        ...settings,
        threadDetailsItems: setThreadDetailsItem(settings, gitActions, !before.gitActions),
      });
      expect(after.gitActions).toBe(!before.gitActions);
      expect(after.repositories).toBe(before.repositories);
    },
  );

  it("orders blocks from the saved list, keeping unknown ids out and missing ones near their default neighbor", () => {
    expect(
      resolveThreadDetailsOrder({
        threadDetailsOrder: ["relationships", "retired", "environment", "branch", "relationships"],
      }),
    ).toEqual([
      "relationships",
      "tasks",
      "usage",
      "machineLoad",
      "environment",
      "folders",
      "workspace",
      "branch",
      "instructions",
      "model",
      "permissions",
      "openIn",
      "scripts",
      "context",
      "connectors",
      "outputs",
      "git",
      "repositories",
      "pullRequests",
      "automations",
      "servers",
    ]);
  });

  it("starts Pull requests as Branch was set, which used to hold them", () => {
    const visibility = resolveThreadDetailsVisibility({
      threadDetailsItems: { branch: false },
      threadDetailsUsageEnabled: false,
    });
    expect(visibility.pullRequests).toBe(false);
  });

  it("saves an order equal to the default as empty", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    const moved = moveThreadDetailsBlock(order, "usage", "environment");
    expect(moved[0]).toBe("usage");
    expect(
      moveThreadDetailsBlock(
        resolveThreadDetailsOrder({ threadDetailsOrder: moved }),
        "usage",
        "tasks",
      ),
    ).toEqual([]);
    expect(moveThreadDetailsBlock(order, "environment", "folders").slice(0, 2)).toEqual([
      "folders",
      "environment",
    ]);
  });
});
