import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  chooseLinkedAccount,
  chooseTaskAccount,
  offeredOptionDescriptors,
} from "./taskAccountChoice.ts";

const now = Date.parse("2026-09-13T00:00:00.000Z");
const checkedAt = "2026-09-13T00:00:00.000Z";
const resetsAt = "2026-09-13T02:00:00.000Z";
const model = "claude-opus-5";

type Limits = ServerProvider["usageLimits"];
const used = (usedPercent: number, id = "five_hour"): Limits => ({
  checkedAt,
  windows: [{ id, kind: "session", label: "Session", usedPercent, resetsAt }],
});

/** A full window the provider keeps serving for money. */
const overage: Limits = {
  checkedAt,
  windows: [
    {
      id: "five_hour",
      kind: "session",
      label: "Session",
      usedPercent: 100,
      resetsAt,
      overageAllowed: true,
    },
  ],
};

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

const choose = (
  accounts: ReadonlyArray<ServerProvider>,
  { named, maySwitch = true }: { named?: string | undefined; maySwitch?: boolean } = {},
) =>
  chooseTaskAccount({
    named: named === undefined ? undefined : ProviderInstanceId.make(named),
    own: ProviderInstanceId.make("own"),
    fallback: accounts[0]!.instanceId,
    maySwitch,
    accounts,
    model,
    now,
  });

const billedPerUse = (id: string, usageLimits?: Limits): ServerProvider => ({
  ...account(id, usageLimits),
  apiProvider: { id: "openrouter", name: "OpenRouter" },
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
        account("own", used(100)),
        account("stale", { ...used(0)!, unavailable: { reason: "probeFailed" } }),
        account("room", used(80)),
      ],
      picked: "room",
      reason: `This chat's account, OWN, is full until ${resetsAt}. ROOM has usage left.`,
    },
    {
      name: "takes the first account of another provider although its usage is unknown",
      accounts: [account("first"), account("second", used(0))],
      picked: "first",
      reason: "FIRST was picked for this provider. It has unknown usage.",
    },
    {
      name: "passes over an account billed per use",
      accounts: [account("own", used(100)), billedPerUse("api", used(0)), account("b", used(1))],
      picked: "b",
      reason: `This chat's account, OWN, is full until ${resetsAt}. B has usage left.`,
    },
    {
      name: "passes over an account signed in with an API key",
      accounts: [
        account("own", used(100)),
        { ...account("key", used(0)), auth: { status: "authenticated" as const, type: "apiKey" } },
        account("b", used(1)),
      ],
      picked: "b",
      reason: `This chat's account, OWN, is full until ${resetsAt}. B has usage left.`,
    },
    {
      name: "does not count paid overage as room",
      accounts: [account("own", used(100)), account("over", overage), account("b", used(1))],
      picked: "b",
      reason: `This chat's account, OWN, is full until ${resetsAt}. B has usage left.`,
    },
    {
      name: "does not take an API account because only the provider was named",
      accounts: [billedPerUse("api", used(0)), account("b")],
      picked: "b",
      reason: "B was picked for this provider. It has unknown usage.",
    },
  ])("$name", ({ accounts, named, picked, reason }) => {
    expect(choose(accounts, { named })).toEqual({ instanceId: picked, reason });
  });

  it("asks when every account of the named provider costs extra", () => {
    const choice = choose([billedPerUse("api", used(0)), account("over", overage)]);
    expect(choice).toHaveProperty("ask");
  });

  it("picks a linked computer's account only when it says it costs nothing extra", () => {
    const linked = (id: string, costs?: boolean) => ({
      providerInstanceId: ProviderInstanceId.make(id),
      costsExtra: costs,
    });
    const preferred = ProviderInstanceId.make("same");
    expect(chooseLinkedAccount([linked("same", true), linked("plan", false)], preferred)).toBe(
      "plan",
    );
    expect(chooseLinkedAccount([linked("plan", false), linked("same", false)], preferred)).toBe(
      "same",
    );
    expect(chooseLinkedAccount([linked("same"), linked("api", true)], preferred)).toBeUndefined();
  });

  it("asks, naming the account with room, while switching is off", () => {
    const choice = choose([account("own", used(100)), account("work", used(5))], {
      maySwitch: false,
    });
    expect(choice).toEqual({
      ask: expect.stringContaining('"Use WORK"'),
      offer: {
        full: { instanceId: "own", name: "OWN" },
        others: [{ instanceId: "work", name: "WORK" }],
      },
    });
  });

  it.each([
    {
      name: "every account is full",
      accounts: [account("own", used(100)), account("b", used(100))],
    },
    { name: "the rest have unknown usage", accounts: [account("own", used(100)), account("b")] },
    { name: "the only account is full", accounts: [account("b", used(100))] },
    {
      name: "only an account billed per use has room",
      accounts: [account("own", used(100)), billedPerUse("api", used(0))],
    },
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
