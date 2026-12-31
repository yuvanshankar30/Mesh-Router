import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { OrchestrationV2DomainEvent } from "@meshrouter/contracts/orchestrationV2";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { helperLimitFailure } from "../mcp/helperLimitFailure.ts";
import { routineSpan } from "@meshrouter/shared/observability";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";
import { accountsLimitedInChat, chooseHandoverAccount } from "../mcp/taskAccountChoice.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";

// Events that can make a thread a candidate or change its command; streaming items cannot.
const affectsLimitRecovery = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  // A helper on a linked machine that finishes frees a place in its job.
  event.type === "subagent.updated" ||
  event.type.startsWith("provider-session.") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const due = DueHint.make();
  yield* forkParked(
    Stream.runForEach(orchestrator.streamReactorEvents("withTurnItems"), (event) =>
      affectsLimitRecovery(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  if (Option.isSome(providers)) {
    yield* forkParked(Stream.runForEach(providers.value.streamChanges, () => due.invalidate));
  }
  let seenFreed = 0;
  let seenWaits = 0;
  return Effect.fn("UsageLimitRecoveryWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    // A helper waiting for a place is woken by one given back, which no event shows.
    const freed = threads.helperPlaces.freed();
    // Nor does one show that a lead began to wait for its helper's handover.
    const waits = orchestrator.handoverWaits.added();
    if (freed === seenFreed && waits === seenWaits && (yield* due.isIdle(nowMs))) return;
    seenFreed = freed;
    seenWaits = waits;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    let nextReset = Infinity;
    if (
      preferences.usageLimitRecoveryMode === "handover" &&
      preferences.usageLimitHandoverAccounts.length > 0 &&
      Option.isSome(providers)
    ) {
      const limited = yield* projections.getLimitRecoveryCandidates({
        now,
        autoResume: false,
        snooze: false,
        activeLimitsOnly: true,
      });
      const accounts = yield* providers.value.getProviders;
      const limitedAccounts = new Set(limited.map(({ providerInstanceId }) => providerInstanceId));
      for (const thread of limited) {
        const resetMs = Date.parse(thread.usageLimitResetAt ?? "");
        if (resetMs > nowMs) nextReset = Math.min(nextReset, resetMs);
        if (thread.latestRunId === null) continue;
        // One unreadable chat must not keep the others from moving on.
        const records = yield* projections
          .getThreadRecords(thread.id, ["runs", "turnItems"], { turnItemTypes: ["error"] })
          .pipe(Effect.option);
        if (Option.isNone(records)) continue;
        const target = chooseHandoverAccount({
          source: thread.providerInstanceId,
          model: thread.latestRunModel,
          allowed: preferences.usageLimitHandoverAccounts,
          allowedPaid: preferences.usageLimitHandoverPaidAccounts,
          accounts,
          limited: new Set([
            ...limitedAccounts,
            ...accountsLimitedInChat({ ...records.value, accounts, now: nowMs }),
          ]),
          now: nowMs,
        });
        if (target === undefined) continue;
        const started = yield* orchestrator
          .handoverLimitedRun({
            threadId: thread.id,
            runId: thread.latestRunId,
            ...target,
          })
          .pipe(Effect.orElseSucceed(() => false));
        if (started) return;
      }
    }
    // These handovers did not start, and may never: the other account filled up or was taken off the
    // list, the budget ran out, the limit reset. The lead then hears that its helper failed.
    for (const threadId of orchestrator.handoverWaits.threadIds()) {
      yield* orchestrator.recoverDelegatedTask(threadId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.limit-recovery.task-update-failed", {
            threadId,
            cause,
          }),
        ),
      );
    }
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: preferences.autoResumeLimitedThreads,
      snooze: preferences.snoozeLimitedThreads,
    });
    let acted = false;
    for (const thread of candidates) {
      const command = limitRecoveryCommand(
        thread,
        preferences.autoResumeLimitedThreads,
        nowMs,
        preferences.snoozeLimitedThreads,
      );
      if (command === null) continue;
      yield* Effect.gen(function* () {
        if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
          yield* orchestrator.autoArmLimitRecovery({
            commandId: command.commandId,
            threadId: command.threadId,
            limitRecovery: command.limitRecovery,
          });
        } else {
          yield* threads.dispatch(command);
        }
        acted = true;
      }).pipe(
        // A helper in a full job waits for a place: the event that frees one sweeps again.
        Effect.catchIf(
          (error) => helperLimitFailure(error) !== undefined,
          () => Effect.void,
        ),
        Effect.catchCause((cause) => {
          acted = true;
          return Effect.logWarning("orchestration-v2.limit-recovery.dispatch-failed", {
            threadId: thread.id,
            cause,
          });
        }),
      );
    }
    // A sweep that acted, or failed to, re-checks on the next tick.
    if (acted) return;
    const wakeAt = yield* projections.getLimitRecoveryWakeAt(now);
    yield* due.record(
      readVersion,
      Math.min(
        wakeAt ?? Infinity,
        orchestrator.handoverWaits.threadIds().length > 0 ? nextReset : Infinity,
      ),
      nowMs,
    );
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
