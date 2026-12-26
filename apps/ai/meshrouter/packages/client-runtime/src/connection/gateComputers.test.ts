import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { gateBaseUrls, gateRegistration, nextKnownComputers } from "./gateComputers.ts";

const ypc = { id: "ypc", label: "ypc", environmentId: EnvironmentId.make("env-ypc") };

describe("gate computers", () => {
  it("mounts each computer under its own path", () => {
    expect(gateBaseUrls("https://ai.example.com", "ypc")).toEqual({
      httpBaseUrl: "https://ai.example.com/env/ypc/",
      wsBaseUrl: "wss://ai.example.com/env/ypc/",
    });
    expect(gateRegistration(ypc, "https://ai.example.com").target.connectionId).toBe("gate:ypc");
  });

  it("keeps an offline computer registered", () => {
    expect(
      nextKnownComputers([ypc], [{ id: "ypc", label: "ypc", online: false }], new Map()),
    ).toEqual([ypc]);
  });

  it("registers a computer only once its environment is known", () => {
    const listed = [{ id: "mac", label: "mac", online: true }];
    expect(nextKnownComputers([], listed, new Map())).toEqual([]);
    expect(
      nextKnownComputers([], listed, new Map([["mac", EnvironmentId.make("env-mac")]])),
    ).toEqual([{ id: "mac", label: "mac", environmentId: "env-mac" }]);
  });

  it("drops a computer the gate no longer lists", () => {
    expect(nextKnownComputers([ypc], [], new Map())).toEqual([]);
  });
});
