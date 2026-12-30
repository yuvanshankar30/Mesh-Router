/**
 * When work nobody asked for may run: health checks, usage reads and folder rescans. Each can
 * start an agent's program, so they wait out a server start or a new connection, take turns and
 * grow further apart while nobody touches anything. A person's own refresh never comes here.
 */
import type { ServerProviderUsageLimits } from "@t3tools/contracts/providerUsageLimits";
import { resolveServerBackgroundActivitySettings } from "@t3tools/shared/backgroundActivitySettings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";

const HOLD_MS = 10_000;
// A device that keeps reconnecting must not put upkeep off for good.
const MAX_HOLD_MS = 30_000;
const PLACES = 2;
// Checks started this far apart run about two at a time.
const SPACING_MS = 1_500;
// Instances built later than this after the server is ready were added by a person.
const STARTUP_WINDOW_MS = 30_000;
const SLOW_MS = 10_000;
const NEAR_LIMIT_PERCENT = 80;
const SHARED_MS = 60_000;
const MAX_INTERVALS = 6;
const MAX_INTERVALS_IN_USE = 2;

export interface UsagePace {
  readonly readAt: number;
  /** Reads in a row that showed nothing new; a slow or failed one counts twice. */
  readonly quiet: number;
}

const readingOf = (usage: ServerProviderUsageLimits | undefined) =>
  JSON.stringify([
    usage?.unavailable?.reason,
    usage?.windows.map((window) => [window.id, window.usedPercent, window.resetsAt]),
  ]);

export function usageReadDue(input: {
  readonly pace: UsagePace | undefined;
  readonly usage: ServerProviderUsageLimits | undefined;
  readonly now: number;
  readonly interval: number;
  readonly inUse: boolean;
}): boolean {
  const { pace, usage, now, interval, inUse } = input;
  // A reading taken by a check or a running turn is as good as one taken here.
  const shown = usage?.windows.length && !usage.unavailable ? Date.parse(usage.checkedAt) : 0;
  const readAt = Math.max(pace?.readAt ?? 0, shown);
  if (readAt === 0) return true;
  const windows = usage?.windows ?? [];
  if (
    windows.some(
      ({ resetsAt }) => resetsAt && readAt < Date.parse(resetsAt) && now >= Date.parse(resetsAt),
    )
  )
    return true;
  const intervals = windows.some(({ usedPercent }) => usedPercent >= NEAR_LIMIT_PERCENT)
    ? 1
    : Math.min(2 ** (pace?.quiet ?? 0), inUse ? MAX_INTERVALS_IN_USE : MAX_INTERVALS);
  // Clients ask every interval, so a little early still counts.
  return now - readAt >= intervals * interval * 0.9;
}

export interface CheckPace {
  readonly askedAt: number;
  readonly ranAt: number;
  readonly runs: number;
}

/** Whether the periodic check due now runs, and what to remember for the next one. */
export function paceCheck(input: {
  readonly pace: CheckPace | undefined;
  readonly now: number;
  readonly interval: number;
  readonly inUse: boolean;
}): { readonly due: boolean; readonly pace: CheckPace } {
  const { pace, now, interval, inUse } = input;
  if (inUse || pace === undefined) {
    return { due: true, pace: { askedAt: now, ranAt: now, runs: inUse ? 0 : 1 } };
  }
  // A quick recheck after a failed one belongs to the run before it.
  if (now - pace.askedAt < interval / 2 && pace.ranAt === pace.askedAt) {
    return { due: true, pace: { askedAt: now, ranAt: now, runs: pace.runs } };
  }
  const intervals = Math.min(2 ** Math.max(pace.runs - 1, 0), MAX_INTERVALS);
  return now - pace.ranAt >= intervals * interval * 0.9
    ? { due: true, pace: { askedAt: now, ranAt: now, runs: pace.runs + 1 } }
    : { due: false, pace: { ...pace, askedAt: now } };
}

export class ProviderUpkeep extends Context.Service<
  ProviderUpkeep,
  {
    readonly clientConnected: Effect.Effect<void>;
    /** Waits out a hold, then runs `work` as one of at most two. */
    readonly turn: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Whether an instance's periodic check runs now; if so, waits for its start time. */
    readonly checkDue: (instanceId: string) => Effect.Effect<boolean>;
    /** Waits before a first check, while the server has only just started. */
    readonly startSlot: Effect.Effect<void>;
    /**
     * One answer for the accounts that would all ask one program the same thing, such as its
     * version. `key` names the program file as it is now, so an updated one is asked again.
     */
    readonly shared: <A, E, R>(
      key: string,
      keep: (answer: A) => boolean,
      probe: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** Runs a usage read no person asked for, if one is due. */
    readonly readUsage: <E, R>(
      key: object,
      usage: ServerProviderUsageLimits | undefined,
      read: Effect.Effect<ServerProviderUsageLimits | undefined, E, R>,
    ) => Effect.Effect<void, E, R>;
  }
>()("t3/provider/ProviderUpkeep") {}

export const make = Effect.gen(function* () {
  const policy = yield* BackgroundPolicy.BackgroundPolicy;
  const settings = yield* ServerSettings.ServerSettingsService;
  const places = yield* Semaphore.make(PLACES);
  const checks = new Map<string, CheckPace>();
  const usageReads = new WeakMap<object, UsagePace>();
  const answers = new Map<string, { readonly at: number; readonly answer: unknown }>();
  const asking = new Map<string, Semaphore.Semaphore>();
  let heldSince = 0;
  let heldUntil = 0;
  let nextStart = 0;
  let readyAt: number | undefined;

  const interval = settings.getSettings.pipe(
    Effect.map((current) =>
      Duration.toMillis(
        resolveServerBackgroundActivitySettings(current).providerHealthRefreshInterval,
      ),
    ),
    Effect.orElseSucceed(() => 5 * 60_000),
  );
  const inUse = policy.snapshot.pipe(
    Effect.map(({ leases }) => leases.some((lease) => lease.visible && lease.recentlyInteracted)),
  );

  const waitForStart = Effect.fnUntraced(function* (notBefore: number) {
    const now = yield* Clock.currentTimeMillis;
    const startAt = Math.max(now, heldUntil, notBefore, nextStart);
    nextStart = startAt + SPACING_MS;
    if (startAt > now) yield* Effect.sleep(startAt - now);
  });

  const waitOutHold: Effect.Effect<void> = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now >= heldUntil) return;
    yield* Effect.sleep(heldUntil - now);
    // A client that connected meanwhile starts the wait again.
    yield* waitOutHold;
  });

  const turn = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    waitOutHold.pipe(Effect.andThen(places.withPermits(1)(work)));

  const shared = <A, E, R>(
    key: string,
    keep: (answer: A) => boolean,
    probe: Effect.Effect<A, E, R>,
  ) =>
    Effect.suspend(() => {
      const one = asking.get(key) ?? Semaphore.makeUnsafe(1);
      asking.set(key, one);
      return one.withPermits(1)(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const held = answers.get(key);
          if (held && now - held.at < SHARED_MS) return held.answer as A;
          const answer = yield* probe;
          if (keep(answer)) answers.set(key, { at: now, answer });
          return answer;
        }),
      );
    });

  const readUsage = Effect.fn("ProviderUpkeep.readUsage")(function* <E, R>(
    key: object,
    usage: ServerProviderUsageLimits | undefined,
    read: Effect.Effect<ServerProviderUsageLimits | undefined, E, R>,
  ) {
    const pace = usageReads.get(key);
    const now = yield* Clock.currentTimeMillis;
    if (!usageReadDue({ pace, usage, now, interval: yield* interval, inUse: yield* inUse })) return;
    const quiet = pace?.quiet ?? 0;
    // Claimed before the wait, so a second request meanwhile does not queue the same read.
    usageReads.set(key, { readAt: now, quiet });
    yield* turn(
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis;
        const result = yield* Effect.exit(read);
        const endedAt = yield* Clock.currentTimeMillis;
        const next = Exit.isSuccess(result) ? result.value : undefined;
        const poor =
          Exit.isFailure(result) ||
          next?.unavailable?.reason === "probeFailed" ||
          endedAt - startedAt >= SLOW_MS;
        usageReads.set(key, {
          readAt: startedAt,
          quiet: poor ? quiet + 2 : readingOf(next) === readingOf(usage) ? quiet + 1 : 0,
        });
        if (Exit.isFailure(result)) return yield* Effect.failCause(result.cause);
      }),
    );
  });

  return ProviderUpkeep.of({
    clientConnected: Effect.map(Clock.currentTimeMillis, (now) => {
      if (now >= heldUntil) heldSince = now;
      heldUntil = Math.min(now + HOLD_MS, heldSince + MAX_HOLD_MS);
    }),
    turn,
    checkDue: Effect.fnUntraced(function* (instanceId) {
      const next = paceCheck({
        pace: checks.get(instanceId),
        now: yield* Clock.currentTimeMillis,
        interval: yield* interval,
        inUse: yield* inUse,
      });
      checks.set(instanceId, next.pace);
      if (next.due) yield* waitForStart(0);
      return next.due;
    }),
    startSlot: Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      readyAt ??= now;
      if (now - readyAt < STARTUP_WINDOW_MS) yield* waitForStart(readyAt + HOLD_MS);
    }),
    shared,
    readUsage,
  });
});

export const layer = Layer.effect(ProviderUpkeep, make);
