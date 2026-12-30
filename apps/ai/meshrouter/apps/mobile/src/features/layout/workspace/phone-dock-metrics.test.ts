import { expect, it } from "vite-plus/test";

import { phoneDockMetrics } from "./phone-dock-metrics";

it("sits above the home indicator", () => {
  expect(phoneDockMetrics({ width: 402, bottomInset: 34, tabCount: 5 })).toEqual({
    tabBottom: 30,
    tabPitch: 74,
    pillWidth: 68,
    startBottom: 85,
    startTop: 141,
    fadeTop: 174,
    fadeSolid: 85,
    listPadding: 165,
  });
});

it("keeps a gap to the edge on a phone with a Home button, and fits its narrow screen", () => {
  const metrics = phoneDockMetrics({ width: 375, bottomInset: 0, tabCount: 5 });
  expect(metrics).toMatchObject({ tabBottom: 8, startBottom: 63, startTop: 119, listPadding: 143 });
  expect(metrics.tabPitch).toBeCloseTo(68.6);
  expect(metrics.pillWidth).toBeCloseTo(62.6);
});

it("does not spread a few tabs across the screen", () => {
  expect(phoneDockMetrics({ width: 402, bottomInset: 34, tabCount: 3 })).toMatchObject({
    tabPitch: 80,
    pillWidth: 68,
  });
});
