/**
 * When work nobody asked for may run: health checks, usage reads and folder rescans. Each can
 * start an agent's program, so they wait out a server start or a new connection, take turns and
 * grow further apart while nothing changes. A person's own refresh never comes here.
 */
import type { ServerProviderUsageLimits } from "@meshrouter/contracts/providerUsageLimits";
import { resolveServerBackgroundActivitySettings } from "@meshrouter/shared/backgroundActivitySettings";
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
// With no saved status the screen has nothing to show for a provider, so its first check hurries.
const UNKNOWN_PLACES = 4;
// Checks started this far apart run about two at a time.
const SPACING_MS = 1_500;
// Instances built later than this after the server is ready were added by a person.
const STARTUP_WINDOW_MS = 30_000;
// However many providers wait their turn, the last starts by now after the server is ready.
const LAST_START_MS = 25_000;
const SLOW_MS = 10_000;
const NEAR_LIMIT_PERCENT = 80;
const SHARED_MS = 60_000;
const MAX_CHECK_INTERVALS = 6;
const MAX_USAGE_INTERVALS = 2;
/** Limits older than this are read when a person opens them, however long the interval is. */
const VIEWED_MS = 5 * 60_000;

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
  /** Someone has just opened the limits. */
  readonly viewed: boolean;
}): boolean {
  const { pace, usage, now, interval, viewed } = input;
  // A reading taken by a check or a running turn is as good as one taken here. One from the
  // future was stamped before the clock was set back, so its age is unknown.
  const shown = usage?.windows.length && !usage.unavailable ? Date.parse(usage.checkedAt) : 0;
  const readAt = Math.max(0, ...[pace?.readAt ?? 0, shown].filter((at) => at <= now));
  if (readAt === 0) return true;
  const windows = usage?.windows ?? [];
  if (
    windows.some(
      ({ resetsAt }) => resetsAt && readAt < Date.parse(resetsAt) && now >= Date.parse(resetsAt),
    )
  )
    return true;
  // Clients ask every interval, so a little early still counts.
  if (viewed) return now - readAt >= Math.min(interval, VIEWED_MS) * 0.9;
  const intervals = windows.some(({ usedPercent }) => usedPercent >= NEAR_LIMIT_PERCENT)
    ? 1
    : Math.min(2 ** (pace?.quiet ?? 0), MAX_USAGE_INTERVALS);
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
  const intervals = Math.min(2 ** Math.max(pace.runs - 1, 0), MAX_CHECK_INTERVALS);
  return now - pace.ranAt >= intervals * interval * 0.9
    ? { due: true, pace: { askedAt: now, ranAt: now, runs: pace.runs + 1 } }
    : { due: false, pace: { ...pace, askedAt: now } };
}

export class ProviderUpkeep extends Context.Service<
  ProviderUpkeep,
  {
    readonly clientConnected: Effect.Effect<void>;
    /** Waits out a hold unless a person is looking, then runs `work` as one of at most two. */
    readonly turn: <A, E, R>(
      work: Effect.Effect<A, E, R>,
      options?: { readonly viewed?: boolean },
    ) => Effect.Effect<A, E, R>;
    /** Whether an instance's periodic check runs now; if so, waits for its start time. */
    readonly checkDue: (instanceId: string) => Effect.Effect<boolean>;
    /**
     * Runs an instance's first check. Just after the server starts it waits its turn if its
     * status is `known` from the last run; without one the check starts at once.
     */
    readonly firstCheck: <A, E, R>(
      known: boolean,
      check: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /**
     * One answer for the accounts that would all ask one program the same thing, such as its
     * version. `key` names the program file as it is now, so an updated one is asked again.
     * An answer not worth keeping still serves those who already waited for it.
     */
    readonly shared: <A, E, R>(
      key: string,
      keep: (answer: A) => boolean,
      probe: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** Runs a usage read no person asked for, if one is due. `viewed`: someone opened the limits. */
    readonly readUsage: <E, R>(
      key: object,
      usage: ServerProviderUsageLimits | undefined,
      read: Effect.Effect<ServerProviderUsageLimits | undefined, E, R>,
      viewed: boolean,
    ) => Effect.Effect<void, E, R>;
  }
>()("meshrouter/provider/ProviderUpkeep") {}

// Waits and spacing must not follow a wall clock that is set back or forward.
const elapsed = Effect.map(Clock.monotonicTimeNanos, (nanos) => Number(nanos / 1_000_000n));

interface UsageClaim extends UsagePace {
  /** Set while the read still waits for its turn: when the last one was. */
  readonly waitingSince?: number;
}

interface SharedAnswer {
  readonly order: number;
  readonly keptAt: number | undefined;
  readonly answer: unknown;
}

export const make = Effect.gen(function* () {
  const policy = yield* BackgroundPolicy.BackgroundPolicy;
  const settings = yield* ServerSettings.ServerSettingsService;
  const places = yield* Semaphore.make(PLACES);
  const unknownPlaces = yield* Semaphore.make(UNKNOWN_PLACES);
  const checks = new Map<string, CheckPace>();
  const usageReads = new WeakMap<object, UsageClaim>();
  const answers = new Map<string, SharedAnswer>();
  const asking = new Map<string, Semaphore.Semaphore>();
  let answered = 0;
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

  const waitForStart = Effect.fnUntraced(function* (notBefore: number, notAfter: number) {
    const now = yield* elapsed;
    const startAt = Math.max(now, Math.min(Math.max(heldUntil, notBefore, nextStart), notAfter));
    nextStart = startAt + SPACING_MS;
    if (startAt > now) yield* Effect.sleep(startAt - now);
  });

  const waitOutHold: Effect.Effect<void> = Effect.gen(function* () {
    const now = yield* elapsed;
    if (now >= heldUntil) return;
    yield* Effect.sleep(heldUntil - now);
    // A client that connected meanwhile starts the wait again.
    yield* waitOutHold;
  });

  const turn = <A, E, R>(work: Effect.Effect<A, E, R>, options?: { readonly viewed?: boolean }) =>
    (options?.viewed ? Effect.void : waitOutHold).pipe(Effect.andThen(places.withPermit(work)));

  const shared = <A, E, R>(
    key: string,
    keep: (answer: A) => boolean,
    probe: Effect.Effect<A, E, R>,
  ) =>
    Effect.suspend(() => {
      const one = asking.get(key) ?? Semaphore.makeUnsafe(1);
      asking.set(key, one);
      const cameAfter = answered;
      return one.withPermit(
        Effect.gen(function* () {
          const now = yield* elapsed;
          const held = answers.get(key);
          const kept = held?.keptAt !== undefined && now - held.keptAt < SHARED_MS;
          if (held && (kept || held.order > cameAfter)) return held.answer as A;
          const answer = yield* probe;
          answers.set(key, {
            order: ++answered,
            keptAt: keep(answer) ? now : undefined,
            answer,
          });
          return answer;
        }),
      );
    });

  const readUsage = Effect.fn("ProviderUpkeep.readUsage")(function* <E, R>(
    key: object,
    usage: ServerProviderUsageLimits | undefined,
    read: Effect.Effect<ServerProviderUsageLimits | undefined, E, R>,
    viewed: boolean,
  ) {
    const every = yield* interval;
    const claimed = usageReads.get(key);
    // Whoever looks at the limits does not wait behind a read that is still held back.
    const pace =
      viewed && claimed?.waitingSince !== undefined
        ? { ...claimed, readAt: claimed.waitingSince }
        : claimed;
    const now = yield* Clock.currentTimeMillis;
    if (!usageReadDue({ pace, usage, now, interval: every, viewed })) return;
    const quiet = pace?.quiet ?? 0;
    // Claimed before the wait, so a second request meanwhile does not queue the same read.
    const claim: UsageClaim = { readAt: now, quiet, waitingSince: pace?.readAt ?? 0 };
    usageReads.set(key, claim);
    yield* turn(
      Effect.gen(function* () {
        if (usageReads.get(key) !== claim) return;
        const startedAt = yield* Clock.currentTimeMillis;
        usageReads.set(key, { readAt: startedAt, quiet });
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
      { viewed },
    );
  });

  return ProviderUpkeep.of({
    clientConnected: Effect.map(elapsed, (now) => {
      if (now >= heldUntil) heldSince = now;
      heldUntil = Math.min(now + HOLD_MS, heldSince + MAX_HOLD_MS);
    }),
    turn,
    checkDue: Effect.fnUntraced(function* (instanceId) {
      const next = paceCheck({
        pace: checks.get(instanceId),
        now: yield* elapsed,
        interval: yield* interval,
        inUse: yield* inUse,
      });
      checks.set(instanceId, next.pace);
      if (next.due) yield* waitForStart(0, Infinity);
      return next.due;
    }),
    firstCheck: Effect.fn("ProviderUpkeep.firstCheck")(function* <A, E, R>(
      known: boolean,
      check: Effect.Effect<A, E, R>,
    ) {
      const now = yield* elapsed;
      readyAt ??= now;
      if (now - readyAt >= STARTUP_WINDOW_MS) return yield* check;
      if (!known) return yield* unknownPlaces.withPermit(check);
      yield* waitForStart(readyAt + HOLD_MS, readyAt + LAST_START_MS);
      return yield* check;
    }),
    shared,
    readUsage,
  });
});

export const layer = Layer.effect(ProviderUpkeep, make);
