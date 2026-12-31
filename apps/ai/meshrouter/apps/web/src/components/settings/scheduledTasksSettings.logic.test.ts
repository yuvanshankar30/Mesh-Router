import { describe, expect, it } from "vite-plus/test";

import { scheduledRelativeLabel, scheduleLabel } from "./scheduledTasksSettings.logic";

describe("scheduleLabel", () => {
  it("names a webhook and an interval", () => {
    expect(scheduleLabel({ type: "webhook", signature: null }, "24-hour")).toBe("On webhook");
    expect(scheduleLabel({ type: "interval", everyMs: 120_000 }, "24-hour")).toBe("Every 2 min");
    expect(scheduleLabel({ type: "interval", everyMs: 90_000 }, "24-hour")).toBe("Every 90 sec");
  });
});

describe("scheduledRelativeLabel", () => {
  const now = Date.parse("2026-03-09T10:00:00.000Z");

  it.each([
    [null, "Not scheduled"],
    ["2026-03-09T10:00:30.000Z", "in under a minute"],
    ["2026-03-09T10:05:00.000Z", "in 5m"],
    ["2026-03-09T13:00:00.000Z", "in 3h"],
    ["2026-03-11T10:00:00.000Z", "in 2d"],
  ])("says when %s runs", (value, label) => {
    expect(scheduledRelativeLabel(value, now)).toBe(label);
  });
});
