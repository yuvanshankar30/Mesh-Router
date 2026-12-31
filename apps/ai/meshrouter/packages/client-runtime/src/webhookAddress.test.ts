import { describe, expect, it } from "@effect/vitest";

import { gateBaseUrls } from "./connection/gateComputers.ts";
import { webhookAddress } from "./webhookAddress.ts";

const endpoint = { path: "/api/hooks/task/key", url: null, hasSecret: false };

describe("webhookAddress", () => {
  it("copies a public address as it is", () => {
    expect(
      webhookAddress({ ...endpoint, url: "https://hooks.example.com/a" }, "http://desk.test/"),
    ).toEqual({ address: "https://hooks.example.com/a", copyable: true, note: null });
  });

  it("offers no address for a computer behind the website, which passes no hook on", () => {
    const { httpBaseUrl } = gateBaseUrls("https://meshrouter.example.com", "desk");
    expect(webhookAddress(endpoint, httpBaseUrl)).toEqual({
      address: endpoint.path,
      copyable: false,
      note: "The website does not pass webhooks on. Call this computer's own address.",
    });
  });

  it("says when no address is known, or only the computer itself can call it", () => {
    expect(webhookAddress(endpoint, null)).toEqual({
      address: endpoint.path,
      copyable: false,
      note: "This computer has no address others can call.",
    });
    expect(webhookAddress(endpoint, "http://127.0.0.1:3000/")).toEqual({
      address: "http://127.0.0.1:3000/api/hooks/task/key",
      copyable: true,
      note: "Only this computer can call this address.",
    });
  });

  it("copies the address the app reaches the computer at", () => {
    expect(webhookAddress(endpoint, "http://desk.example.test:3000/")).toEqual({
      address: "http://desk.example.test:3000/api/hooks/task/key",
      copyable: true,
      note: "Works wherever this computer's address can be reached.",
    });
  });
});
