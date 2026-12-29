import { describe, expect, it } from "vite-plus/test";

import { threadListStatusDotClassName } from "./threadListDotShape";

describe("threadListStatusDotClassName", () => {
  it("draws a working dot as a hollow ring", () => {
    const working = threadListStatusDotClassName("working");
    expect(working).toContain("border-[1.5px]");
    expect(working).toContain("border-adaptive-sky-600-400");
    expect(working).toContain("bg-transparent");
    expect(working).not.toContain("bg-adaptive");
  });

  it("keeps unread dots solid, in the colour its list uses", () => {
    expect(threadListStatusDotClassName("unread")).toBe("bg-adaptive-sky-600-400");
    expect(threadListStatusDotClassName("unread")).not.toContain("border");
    expect(threadListStatusDotClassName("unread", "bg-adaptive-emerald-600-400")).toBe(
      "bg-adaptive-emerald-600-400",
    );
  });

  it("keeps attention and failed dots solid", () => {
    expect(threadListStatusDotClassName("attention")).toBe("bg-warning-foreground");
    expect(threadListStatusDotClassName("failed")).toBe("bg-danger-foreground");
  });
});
