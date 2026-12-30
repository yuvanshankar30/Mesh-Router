import { expect, it } from "vite-plus/test";

import { cn } from "./cn";

it("keeps our own text sizes beside a text colour", () => {
  for (const size of ["text-page-title", "text-row-title", "text-row-detail"]) {
    expect(cn(size, "text-foreground")).toBe(`${size} text-foreground`);
    expect(cn(size, "text-sm")).toBe("text-sm");
  }
});
