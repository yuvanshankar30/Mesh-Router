import { expect, it } from "vite-plus/test";

import { threadListStatusDotClassName } from "./threadListDotShape";

it("draws work as a hollow ring and every other state as a filled dot", () => {
  const working = threadListStatusDotClassName("working");
  expect(working).toContain("border-[1.5px]");
  expect(working).toContain("bg-transparent");
  for (const dot of ["attention", "failed", "unread"] as const) {
    expect(threadListStatusDotClassName(dot)).toMatch(/^bg-status-/);
  }
});
