import { expect, it } from "@effect/vitest";
import type { HostPowerSnapshot } from "@t3tools/contracts/background";
import type { ServerProviderUsageLimits } from "@t3tools/contracts/providerUsageLimits";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderUpkeep from "./ProviderUpkeep.ts";

const interval = 300_000;

const usage = (usedPercent: number, resetsAt?: string): ServerProviderUsageLimits => ({
  checkedAt: "1970-01-01T00:00:00.000Z",
  windows: [
    {
      id: "five_hour",
      kind: "session",
      label: "5 hours",
      usedPercent,
      ...(resetsAt ? { resetsAt } : {}),
    },
  ],
});

it("spaces usage reads that show nothing new", () => {
  const due = (input: {
    quiet: number;
    after: number;
    percent?: number;
    inUse?: boolean;
    resetsAt?: string;
  }) =>
    ProviderUpkeep.usageReadDue({
      pace: { readAt: 1_000, quiet: input.quiet },
      usage: usage(input.percent ?? 10, input.resetsAt),
      now: 1_000 + input.after,
      interval,
      inUse: input.inUse ?? false,
    });
  expect(due({ quiet: 0, after: interval })).toBe(true);
  expect(due({ quiet: 1, after: interval })).toBe(false);
  expect(due({ quiet: 1, after: 2 * interval })).toBe(true);
  // Never further apart than six intervals, or two while somebody is at it.
  expect(due({ quiet: 9, after: 6 * interval })).toBe(true);
  expect(due({ quiet: 9, after: 2 * interval, inUse: true })).toBe(true);
  // Near the limit and after a reset the reading is wanted on time.
  expect(due({ quiet: 9, after: interval, percent: 85 })).toBe(true);
  expect(due({ quiet: 9, after: 10_000, resetsAt: "1970-01-01T00:00:05.000Z" })).toBe(true);
});

it("spaces checks while nobody touches anything", () => {
  let pace: ProviderUpkeep.CheckPace | undefined;
  const ran: Array<number> = [];
  for (let step = 0; step <= 20; step++) {
    const next = ProviderUpkeep.paceCheck({ pace, now: step * interval, interval, inUse: false });
    pace = next.pace;
    if (next.due) ran.push(step);
  }
  expect(ran).toEqual([0, 1, 3, 7, 13, 19]);
  expect(ProviderUpkeep.paceCheck({ pace, now: 21 * interval, interval, inUse: true }).due).toBe(
    true,
  );
});

// A server with no client.
const layer = ProviderUpkeep.layer.pipe(
  Layer.provide(BackgroundPolicy.layer),
  Layer.provide(
    Layer.succeed(HostPowerMonitor.HostPowerMonitor, {
      snapshot: Effect.succeed<HostPowerSnapshot>({
        source: "unknown",
        idle: "unknown",
        idleSeconds: null,
        locked: "false",
        suspended: false,
        onBattery: "false",
        lowPowerMode: "false",
        thermalState: "unknown",
        stale: false,
        updatedAt: DateTime.makeUnsafe(0),
      }),
      report: () => Effect.void,
      streamChanges: Stream.empty,
    }),
  ),
  Layer.provide(ServerSettings.layerTest()),
);

it.effect("holds work back after a connection and runs two at a time", () =>
  Effect.gen(function* () {
    const upkeep = yield* ProviderUpkeep.ProviderUpkeep;
    const open = yield* Deferred.make<void>();
    let started = 0;
    const work = upkeep.turn(
      Effect.suspend(() => {
        started++;
        return Deferred.await(open);
      }),
    );
    yield* upkeep.clientConnected;
    const running = yield* Effect.forkChild(
      Effect.all([work, work, work], { concurrency: "unbounded" }),
    );
    yield* TestClock.adjust("9 seconds");
    expect(started).toBe(0);
    yield* TestClock.adjust("1 second");
    expect(started).toBe(2);
    yield* Deferred.succeed(open, undefined);
    yield* Fiber.join(running);
    expect(started).toBe(3);
  }).pipe(Effect.provide(layer)),
);

it.effect("lets work through although a device keeps reconnecting", () =>
  Effect.gen(function* () {
    const upkeep = yield* ProviderUpkeep.ProviderUpkeep;
    let started = 0;
    yield* upkeep.clientConnected;
    yield* Effect.forkChild(upkeep.turn(Effect.sync(() => started++)));
    for (let i = 0; i < 6; i++) {
      yield* TestClock.adjust("5 seconds");
      if (i < 5) yield* upkeep.clientConnected;
    }
    expect(started).toBe(1);
  }).pipe(Effect.provide(layer)),
);

it.effect("asks a program once for every account, and again a minute later", () =>
  Effect.gen(function* () {
    const upkeep = yield* ProviderUpkeep.ProviderUpkeep;
    let asked = 0;
    const version = (code: number) =>
      upkeep.shared(
        `program-${code}`,
        (answer: number) => answer > 0,
        Effect.sync(() => (code === 0 ? (asked++, 0) : ++asked)),
      );
    yield* Effect.all([version(1), version(1)], { concurrency: "unbounded" });
    expect(asked).toBe(1);
    yield* TestClock.adjust("61 seconds");
    yield* version(1);
    expect(asked).toBe(2);
    // An answer not worth keeping is asked for again.
    yield* version(0);
    yield* version(0);
    expect(asked).toBe(4);
  }).pipe(Effect.provide(layer)),
);
