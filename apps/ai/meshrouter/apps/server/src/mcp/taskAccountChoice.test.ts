import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { chooseTaskAccount, offeredOptionDescriptors } from "./taskAccountChoice.ts";

const now = Date.parse("2026-09-13T00:00:00.000Z");
const checkedAt = "2026-09-13T00:00:00.000Z";
const resetsAt = "2026-09-13T02:00:00.000Z";
const model = "claude-opus-5";

type Limits = ServerProvider["usageLimits"];
const used = (usedPercent: number, id = "five_hour"): Limits => ({
  checkedAt,
  windows: [{ id, kind: "session", label: "Session", usedPercent, resetsAt }],
});

function account(id: string, usageLimits?: Limits): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: id.toUpperCase(),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

const choose = (accounts: ReadonlyArray<ServerProvider>, named?: string, own = "own") =>
  chooseTaskAccount({
    named: named === undefined ? undefined : ProviderInstanceId.make(named),
    own: ProviderInstanceId.make(own),
    accounts,
    model,
    now,
  });

describe("chooseTaskAccount", () => {
  it.each([
    {
      name: "keeps a named account although another has room",
      accounts: [account("own", used(10)), account("work", used(90))],
      named: "work",
      picked: "work",
      reason: "WORK was named for this task. It has usage left.",
    },
    {
      name: "keeps a named account that is full, and says so",
      accounts: [account("own", used(10)), account("work", used(100))],
      named: "work",
      picked: "work",
      reason: `WORK was named for this task. It is full until ${resetsAt}.`,
    },
    {
      name: "keeps the chat's account while it has room",
      accounts: [account("other", used(0)), account("own", used(99))],
      picked: "own",
      reason: "OWN is this chat's account. It has usage left.",
    },
    {
      name: "moves off a full account to one with room, past an unknown one",
      accounts: [account("own", used(100)), account("unknown"), account("room", used(50))],
      picked: "room",
      reason: `This chat's account, OWN, is full until ${resetsAt}. ROOM has usage left.`,
    },
    {
      name: "ignores a full window that covers another model",
      accounts: [account("own", used(100, "seven_day_fable")), account("room", used(0))],
      picked: "own",
      reason: "OWN is this chat's account. It has usage left.",
    },
    {
      name: "keeps the chat's account when its usage is unknown, and says so",
      accounts: [account("own"), account("room", used(0))],
      picked: "own",
      reason: "OWN is this chat's account. It has unknown usage.",
    },
    {
      name: "reads a failed usage check as unknown, not as room",
      accounts: [
        account("stale", { ...used(0)!, unavailable: { reason: "probeFailed" } }),
        account("room", used(80)),
      ],
      picked: "room",
      reason: "ROOM has usage left.",
    },
    {
      name: "runs another provider's only account although its usage is unknown",
      accounts: [account("only")],
      picked: "only",
      reason: "ONLY is the only account that can run this. It has unknown usage.",
    },
  ])("$name", ({ accounts, named, picked, reason }) => {
    expect(choose(accounts, named)).toEqual({ instanceId: picked, reason });
  });

  it.each([
    { name: "every account is full", accounts: [account("own", used(100)), account("b", used(100))] },
    { name: "the rest have unknown usage", accounts: [account("own", used(100)), account("b")] },
    { name: "the only account is full", accounts: [account("b", used(100))] },
    { name: "several accounts all have unknown usage", accounts: [account("a"), account("b")] },
  ])("asks when $name", ({ accounts }) => {
    const choice = choose(accounts);
    expect(choice).toHaveProperty("ask");
    for (const { displayName } of accounts) {
      expect("ask" in choice && choice.ask).toContain(displayName);
    }
  });
});

it("offers Ultracode only for Claude accounts", () => {
  const descriptors = [
    { id: "ultracode", label: "Ultracode", type: "boolean" as const },
    {
      id: "effort",
      label: "Effort",
      type: "select" as const,
      options: [
        { id: "high", label: "High" },
        { id: "ultracode", label: "Ultracode" },
      ],
    },
  ];
  const claude = { driver: ProviderDriverKind.make("claudeAgent") };
  const codex = { driver: ProviderDriverKind.make("codex") };
  expect(offeredOptionDescriptors(claude, descriptors)).toEqual(descriptors);
  expect(offeredOptionDescriptors(codex, descriptors)).toEqual([
    { ...descriptors[1], options: [{ id: "high", label: "High" }] },
  ]);
});
