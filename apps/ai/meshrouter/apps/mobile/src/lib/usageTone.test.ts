import { expect, it } from "vite-plus/test";

import { usageTone } from "./usageTone";

it.each([
  [100, "normal"],
  [30.1, "normal"],
  [30, "low"],
  [10.1, "low"],
  [10, "critical"],
  [0, "critical"],
] as const)("%s%% left is %s", (remaining, tone) => {
  expect(usageTone(remaining)).toBe(tone);
});
