import { refreshUsageLimits } from "@meshrouter/client-runtime/state/usage";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { UsageLimitSourceSnapshot } from "@meshrouter/contracts/providerUsageLimits";
import {
  applyServerProviderCheckStamps,
  applyUsageLimitSourceCheckStamps,
  serverProviderCheckStamps,
  usageLimitSourceCheckStamps,
  type ServerProvider,
} from "@meshrouter/contracts/server";
import { UsageLimitSourceId } from "@meshrouter/contracts/usageLimitSourceId";
import { mSource } from "gt-react-native";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  buildSubscriptionUsageSnapshot,
  createWidgetRefresher,
  subscriptionUsageTimeline,
  WIDGET_REFRESH_INTERVAL,
} from "./subscriptionUsageSnapshot";

const checkedAt = "2026-09-05T12:00:00.000Z";
const now = Date.parse(checkedAt);
const window = {
  id: "session",
  kind: "session",
  label: "5 hours",
  usedPercent: 40,
  resetsAt: "2026-09-05T12:10:00.000Z",
} as const;
const limits = { checkedAt, windows: [window] };
const deepLink = "meshrouter-dev://settings/usage?tab=limits";
function provider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "private@example.com" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: limits,
    ...overrides,
  };
}
function presentations(providers: readonly ServerProvider[] = [provider()]) {
  return new Map([
    [
      EnvironmentId.make("env"),
      { entry: { target: { label: "Remote" } }, serverConfig: { providers } },
    ],
  ]);
}

describe("subscription widget snapshots", () => {
  it("uses provider data and its observation time without exposing account emails", () => {
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations([provider({ displayName: "private@example.com" })]),
      deepLink,
    );
    expect(snapshot.checkedAt).toBe(now);
    expect(snapshot.providers[0]).toMatchObject({
      name: "Codex",
      windows: [{ remaining: 60 }],
      expiresAt: now + 10 * 60_000,
    });
    expect(snapshot.url).toBe(deepLink);
    expect(JSON.stringify(snapshot)).not.toContain("private@example.com");
  });
  it("names this app in every text", () => {
    const snapshot = buildSubscriptionUsageSnapshot(presentations(), deepLink);
    expect(snapshot.text).toMatchObject({
      refresh: "Open MeshRouter to refresh",
      tapToConnect: "Tap to connect in MeshRouter",
      moreInApp: { 1: "1 more in MeshRouter" },
      noSessionLimit: "No 5-hour limit reported",
    });
  });
  it("uses the freshest copy of an account across environments before pooling", () => {
    const input = presentations();
    input.set(EnvironmentId.make("other"), {
      entry: { target: { label: "Other" } },
      serverConfig: {
        providers: [
          provider({
            usageLimits: {
              checkedAt: new Date(now + 60_000).toISOString(),
              windows: [{ ...window, usedPercent: 80 }],
            },
          }),
        ],
      },
    });
    const snapshot = buildSubscriptionUsageSnapshot(input, deepLink);
    expect(snapshot.providers[0]?.detail).toBe("Subscription remaining");
    expect(snapshot.providers[0]?.windows[0]?.remaining).toBe(20);
  });
  it("tells two accounts apart by short names, with the same order for every window", () => {
    const weekly = { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 10 } as const;
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations(
        ["work", "home"].map((name) =>
          provider({
            instanceId: ProviderInstanceId.make(name),
            displayName: "alex",
            auth: { status: "authenticated", email: `alex@${name}.example` },
            usageLimits: { checkedAt, windows: [window, weekly] },
          }),
        ),
      ),
      deepLink,
    );
    const names = snapshot.providers[0]?.windows.map((row) =>
      row.accounts?.map((account) => account.name),
    );
    expect(names?.[0]).toHaveLength(2);
    expect(new Set(names?.[0]).size).toBe(2);
    expect(names?.[1]).toEqual(names?.[0]);
    expect(snapshot.providers[0]?.detail).toBe("Subscription remaining");
    expect(snapshot.text?.nextReset).toBe("Next reset {time}");
    expect(snapshot.text?.moreInApp["2"]).toBeDefined();
    expect(JSON.stringify(snapshot)).not.toContain("@");
  });
  it("expires each account by itself, so an old reading does not take the fresh ones along", () => {
    const old = new Date(now - 60 * 60_000).toISOString();
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations([
        provider({ instanceId: ProviderInstanceId.make("awake"), displayName: "awake" }),
        provider({
          instanceId: ProviderInstanceId.make("asleep"),
          displayName: "asleep",
          auth: { status: "authenticated", email: "asleep@example.com" },
          usageLimits: { checkedAt: old, windows: [{ ...window, resetsAt: undefined }] },
        }),
      ]),
      deepLink,
    );
    const codex = snapshot.providers[0];
    expect(codex?.expiresAt).toBe(now + 10 * 60_000);
    expect(
      Object.fromEntries(
        codex?.windows[0]?.accounts?.map((account) => [account.name, account.expiresAt]) ?? [],
      ),
    ).toEqual({ awake: now + 10 * 60_000, asleep: now - 45 * 60_000 });
    const drawn = subscriptionUsageTimeline(snapshot, now - 60 * 60_000, mSource);
    expect(drawn.map((entry) => entry.date.getTime())).toEqual([
      now - 60 * 60_000,
      now - 45 * 60_000,
      now + 10 * 60_000,
    ]);
    expect(drawn.map((entry) => entry.props.providers[0]?.windows.length)).toEqual([1, 1, 0]);
  });
  it("keeps the account's own limits ahead of a single model's, and marks that one", () => {
    const main = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 10 } as const;
    const model = { id: "seven_day_opus", kind: "weekly", label: "Weekly · Opus", usedPercent: 99 };
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations([
        provider({
          driver: ProviderDriverKind.make("claudeAgent"),
          usageLimits: { checkedAt, windows: [{ ...model, kind: "weekly" }, main] },
        }),
      ]),
      deepLink,
      1,
    );
    const claude = snapshot.providers.find((entry) => entry.name === "Claude");
    expect(claude?.windows.map((row) => [row.label, row.scoped])).toEqual([["Weekly", undefined]]);
    expect(claude?.totalWindows).toBe(2);
  });
  it("counts more accounts than windows for the rows a widget hides", () => {
    const snapshot = buildSubscriptionUsageSnapshot(
      presentations(
        Array.from({ length: 8 }, (_, index) =>
          provider({
            instanceId: ProviderInstanceId.make(`codex${index}`),
            auth: { status: "authenticated", email: `user${index}@example.com` },
          }),
        ),
      ),
      deepLink,
    );
    expect(snapshot.text?.moreInApp["6"]).toMatch(/^6 more in /);
  });
  it("extends widget expiry after unchanged polls via check-stamp deltas without resending catalogs", () => {
    const farReset = "2026-09-05T18:00:00.000Z";
    const models = Array.from({ length: 20 }, (_, index) => ({
      slug: `model-${index}`,
      name: `Model ${index}`,
      isCustom: false,
      capabilities: null,
    }));
    const initialProvider = provider({
      models,
      usageLimits: { checkedAt, windows: [{ ...window, resetsAt: farReset }] },
    });
    const initialHub: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("hub"),
      kind: "cliproxy",
      label: "Team Hub",
      checkedAt,
      accounts: [
        {
          id: "claude-acc",
          driver: ProviderDriverKind.make("claudeAgent"),
          email: "claude@example.com",
          models: ["claude-sonnet"],
          usageLimits: { checkedAt, windows: [{ ...window, resetsAt: farReset }] },
        },
      ],
    };

    const makePresentations = (
      providers: ReadonlyArray<ServerProvider>,
      usageLimitSources: ReadonlyArray<UsageLimitSourceSnapshot>,
    ) =>
      new Map([
        [
          EnvironmentId.make("env"),
          {
            entry: { target: { label: "Remote" } },
            serverConfig: { providers, usageLimitSources },
          },
        ],
      ]);

    const before = buildSubscriptionUsageSnapshot(
      makePresentations([initialProvider], [initialHub]),
      deepLink,
    );
    expect(before.checkedAt).toBe(now);
    expect(before.providers.map((entry) => entry.expiresAt)).toEqual([
      now + 15 * 60_000,
      now + 15 * 60_000,
    ]);

    const tenMinutesLater = "2026-09-05T12:10:00.000Z";
    const tenMinutesLaterMs = Date.parse(tenMinutesLater);
    const providerStamps = serverProviderCheckStamps(
      [initialProvider],
      [
        {
          ...initialProvider,
          checkedAt: tenMinutesLater,
          usageLimits: { ...initialProvider.usageLimits!, checkedAt: tenMinutesLater },
        },
      ],
    );
    const sourceStamps = usageLimitSourceCheckStamps(
      [initialHub],
      [
        {
          ...initialHub,
          checkedAt: tenMinutesLater,
          accounts: [
            {
              ...initialHub.accounts[0]!,
              usageLimits: { ...initialHub.accounts[0]!.usageLimits, checkedAt: tenMinutesLater },
            },
          ],
        },
      ],
    );

    const updatedProviders = applyServerProviderCheckStamps([initialProvider], providerStamps);
    const updatedSources = applyUsageLimitSourceCheckStamps([initialHub], sourceStamps);
    expect(updatedProviders[0]?.models).toBe(models);
    expect(updatedSources[0]?.accounts[0]?.models).toBe(initialHub.accounts[0]?.models);

    const after = buildSubscriptionUsageSnapshot(
      makePresentations(updatedProviders, updatedSources),
      deepLink,
    );
    expect(after.checkedAt).toBe(tenMinutesLaterMs);
    expect(after.providers.map((entry) => entry.expiresAt)).toEqual([
      tenMinutesLaterMs + 15 * 60_000,
      tenMinutesLaterMs + 15 * 60_000,
    ]);
  });
});

it("reads the limits again at every interval, although the last read ended a few seconds in", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const id = EnvironmentId.make("widget-interval");
    let reading = Promise.withResolvers<void>();
    let reads = 0;
    const refresh = createWidgetRefresher(() =>
      refreshUsageLimits(
        id,
        () => {
          reads += 1;
          return reading.promise;
        },
        true,
      ),
    );
    for (const expected of [1, 2, 3]) {
      const tick = now + expected * WIDGET_REFRESH_INTERVAL;
      vi.setSystemTime(tick);
      reading = Promise.withResolvers<void>();
      const refreshed = refresh([id], tick);
      vi.setSystemTime(tick + 4_000);
      reading.resolve();
      await refreshed;
      expect(reads).toBe(expected);
    }
  } finally {
    vi.useRealTimers();
  }
});
