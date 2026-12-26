import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readUsagePagePreferences } from "./usagePagePreferences";

const stored = (value: unknown) =>
  vi.stubGlobal("window", {
    localStorage: { getItem: () => JSON.stringify(value) },
  });

describe("readUsagePagePreferences", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps All time under the value older builds saved for it", () => {
    stored({ metric: "cost", windowDays: "lifetime" });
    expect(readUsagePagePreferences().windowDays).toBe("lifetime");
  });

  it("falls back when a newer build saved a period this one does not know", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stored({ metric: "cost", windowDays: "quarter-century" });
    expect(readUsagePagePreferences()).toEqual({ metric: "limits", windowDays: 30 });
  });
});
