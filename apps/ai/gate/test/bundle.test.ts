import { describe, expect, it } from "vitest";
import { bundle } from "./harness.ts";

describe("bundles", () => {
  it("production holds nothing from local development", async () => {
    const code = await bundle("src/index.ts");
    expect(code).toContain("https://meshrouter.example.com");
    for (const forbidden of [
      /emulator/i,
      /demo-/,
      /127\.0\.0\.1/,
      /localhost/,
      /\bDEV_/,
      /decodeJwt/,
      /dev\.ts/,
    ])
      expect(code).not.toMatch(forbidden);
  });

  it("the local entry still bundles", async () => {
    expect(await bundle("src/dev.ts")).toContain("demo-meshrouter");
  });
});
