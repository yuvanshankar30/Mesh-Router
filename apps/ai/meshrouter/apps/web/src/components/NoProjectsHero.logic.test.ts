import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";

import { connectionFailures, noUsableAgent } from "./NoProjectsHero.logic";

const computer = (id: string, phase: "error" | "connected" | "reconnecting", enabled = true) => ({
  id,
  entry: { enabled },
  connection: { phase },
});

it("explains refused computers, and asks for a project only when one is connected", () => {
  const refused = computer("studio", "error");
  expect(connectionFailures([refused])).toEqual({ failed: [refused], allFailed: true });
  expect(connectionFailures([refused, computer("laptop", "connected")])).toEqual({
    failed: [refused],
    allFailed: false,
  });
  expect(connectionFailures([computer("laptop", "reconnecting")]).allFailed).toBe(false);
  expect(connectionFailures([computer("old", "error", false)]).allFailed).toBe(false);
});

const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex-work"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-09-22T00:00:00Z",
  models: [],
  skills: [],
  slashCommands: [],
};

it("warns when providers loaded and none can start a thread, but not while they are checked", () => {
  const canSetUp = { canInstall: true, canAuthenticate: true };
  const missing = {
    ...provider,
    installed: false,
    status: "error",
    auth: { status: "unknown" },
    setup: canSetUp,
  } as const;
  const signedOut = {
    ...provider,
    status: "error",
    auth: { status: "unauthenticated" },
    setup: canSetUp,
  } as const;
  expect(noUsableAgent(null, null)).toBe(false);
  expect(noUsableAgent([provider], null)).toBe(false);
  expect(noUsableAgent([missing], null)).toBe(true);
  expect(noUsableAgent([signedOut], null)).toBe(true);
  expect(noUsableAgent([provider, signedOut], null)).toBe(false);
  expect(
    noUsableAgent(
      [
        {
          ...missing,
          status: "warning",
          auth: { status: "unknown" },
        },
      ],
      null,
    ),
  ).toBe(false);
  expect(
    noUsableAgent(
      [{ ...signedOut, setup: { canInstall: false, canAuthenticate: false } }],
      null,
    ),
  ).toBe(false);
});
