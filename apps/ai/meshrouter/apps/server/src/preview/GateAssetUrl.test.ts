import { describe, expect, it } from "vite-plus/test";

import { resolveGateAssetUrl } from "./GateAssetUrl.ts";
import { isPdfAssetUrl } from "./PdfDocumentNavigation.ts";

const server = { host: undefined, port: 4100 };
const resolve = (url: string) => resolveGateAssetUrl(new URL(url).href, server);

describe("resolveGateAssetUrl", () => {
  it("loads a gate-mounted asset from this server", () => {
    const resolved = resolve(
      "https://user:secret@gate.example/env/ypc/api/assets/signed.token/a%20b.pdf?v=1#page=2",
    );
    expect(resolved).toBe("http://127.0.0.1:4100/api/assets/signed.token/a%20b.pdf?v=1#page=2");
    expect(isPdfAssetUrl(resolved)).toBe(true);
    expect(resolve("http://127.0.0.1:9/env/mac/api/assets/t/site/index.html")).toBe(
      "http://127.0.0.1:4100/api/assets/t/site/index.html",
    );
  });

  it("uses the address the server is bound to", () => {
    expect(
      resolveGateAssetUrl("https://gate.example/env/mac/api/assets/t/a.pdf", {
        host: "::",
        port: 4100,
      }),
    ).toBe("http://[::1]:4100/api/assets/t/a.pdf");
  });

  it.each([
    "https://gate.example/api/assets/t/a.pdf",
    "https://gate.example/env/ypc/api/auth/session",
    "https://gate.example/env/ypc/api/assets",
    "https://gate.example/env/ypc/api/assets/../auth/session",
    "https://gate.example/env/ypc/api/assets/%2e%2e/auth/session",
    "https://gate.example/env/ypc/api/assets/t/..%2F..%2Fauth",
    "https://gate.example/env/ypc/api/assets/t/..%5cauth",
    "https://gate.example/env/ypc%2Fapi/assets/t/a.pdf",
    "https://gate.example/env/ypc/env/mac/api/assets/t/a.pdf",
    "https://gate.example/x/env/ypc/api/assets/t/a.pdf",
    "https://gate.example/?next=/env/ypc/api/assets/t/a.pdf",
    "file:///env/ypc/api/assets/t/a.pdf",
  ])("leaves %s unchanged", (url) => {
    expect(resolve(url)).toBe(new URL(url).href);
  });
});
