import type { ServerProvider } from "@meshrouter/contracts/server";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { providerAccountStatus } from "./providerSignIn.ts";

const openCode: ServerProvider = {
  instanceId: ProviderInstanceId.make("opencode_work"),
  driver: ProviderDriverKind.make("opencode"),
  enabled: true,
  installed: true,
  version: "1.14.40",
  status: "ready",
  auth: { status: "unknown" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};
const status = (provider: ServerProvider) =>
  providerAccountStatus(provider, null, { discovering: false });

describe("providerAccountStatus", () => {
  it("does not doubt an OpenCode account that only has the free models", () => {
    expect(status(openCode)).toBe("Not connected.");
    expect(status({ ...openCode, status: "warning" })).toBe(
      "MeshRouter can't tell whether you're signed in.",
    );
  });
});
