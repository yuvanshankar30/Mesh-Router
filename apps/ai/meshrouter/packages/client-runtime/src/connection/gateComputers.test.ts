import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { gateBaseUrls, gateRegistration, nextKnownComputers } from "./gateComputers.ts";

const pc = { id: "pc", label: "pc", environmentId: EnvironmentId.make("env-pc") };

describe("gate computers", () => {
  it("mounts each computer under its own path", () => {
    expect(gateBaseUrls("https://ai.example.com", "pc")).toEqual({
      httpBaseUrl: "https://ai.example.com/env/pc/",
      wsBaseUrl: "wss://ai.example.com/env/pc/",
    });
    expect(gateRegistration(pc, "https://ai.example.com").target.connectionId).toBe("gate:pc");
  });

  it("keeps an offline computer registered", () => {
    expect(
      nextKnownComputers([pc], [{ id: "pc", label: "pc", online: false }], new Map()),
    ).toEqual([pc]);
  });

  it("registers a computer only once its environment is known", () => {
    const listed = [{ id: "mac", label: "mac", online: true }];
    expect(nextKnownComputers([], listed, new Map())).toEqual([]);
    expect(
      nextKnownComputers([], listed, new Map([["mac", EnvironmentId.make("env-mac")]])),
    ).toEqual([{ id: "mac", label: "mac", environmentId: "env-mac" }]);
  });

  it("drops a computer the gate no longer lists", () => {
    expect(nextKnownComputers([pc], [], new Map())).toEqual([]);
  });
});
