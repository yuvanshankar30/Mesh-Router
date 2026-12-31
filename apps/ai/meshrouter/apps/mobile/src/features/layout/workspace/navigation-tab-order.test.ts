import { describe, expect, it, vi } from "vite-plus/test";

// oxlint-disable-next-line meshrouter/no-mock-soup-in-tests -- the tab order asks `expo` for a native module, and `expo` cannot load in node
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));

import {
  effectiveHiddenNavigationTabs,
  navigationCustomizationAvailable,
  navigationTabOrder,
  sharedSlotAbsentee,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("keeps the other shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual(["threads", "issues"]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual([
      "threads",
      "pullRequests",
      "usage",
    ]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", "usage"]);
    expect(
      visibleNavigationTabs(undefined, effectiveHiddenNavigationTabs([], "threads", "issues")),
    ).toEqual(["threads", "issues", "usage"]);
  });

  it("leaves Dictation out without the native module (Android)", () => {
    expect(navigationTabOrder(false)).toEqual(["threads", "pullRequests", "issues", "usage"]);
  });

  it("places Dictation between PRs/Issues and Usage on iPhone without turning on customization", () => {
    const order = navigationTabOrder(true);
    expect(order).toEqual(["threads", "pullRequests", "issues", "dictation", "usage"]);
    expect(navigationCustomizationAvailable(order.length - 1)).toBe(false);
    const absent = sharedSlotAbsentee("threads", "pullRequests");
    expect(order.filter((tab) => tab !== absent)).toEqual([
      "threads",
      "pullRequests",
      "dictation",
      "usage",
    ]);
  });
});
