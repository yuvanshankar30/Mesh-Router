import type { EnvironmentId, NodeId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2HelperJob,
  OrchestrationV2ServerCommand,
} from "@meshrouter/contracts/orchestrationV2";
import { helperLink, type HelperLink } from "@meshrouter/contracts/orchestrationV2";
export { helperLink, type HelperLink } from "@meshrouter/contracts/orchestrationV2";
import { writeFileStringAtomically } from "@meshrouter/shared/atomicWrite";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type * as ServerSettings from "../serverSettings.ts";
import { DispatchModeLimit } from "./DispatchModeLimit.ts";
import type { ProjectionStoreV2Error, ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import type { EventSinkV2Shape } from "./EventSink.ts";

/** An agent asked for one more helper than its job may have, or for one nested too deep. */
export class OrchestratorHelperLimitError extends Schema.TaggedError<OrchestratorHelperLimitError>()(
  "OrchestratorHelperLimitError",
  {
    limit: Schema.Literals(["depth", "running", "stopping", "tokens"]),
    /** The setting's value. */
    max: Schema.Number,
    /** The refused helper's depth, or how many helpers the job has running. */
    current: Schema.Number,
    /** How many helpers the refused call would start. */
    requested: Schema.Number,
  },
) {
  override get message(): string {
    const refused =
      this.requested > 1
        ? `None of the ${this.requested} helpers was started.`
        : "The helper was not started.";
    if (this.limit === "stopping") return `This job is stopping. ${refused}`;
    if (this.limit === "tokens")
      return `Job token budget reached (${this.current} of ${this.max} tokens reported). ${refused} Running work can finish.`;
    return this.limit === "depth"
      ? `Helper depth limit reached (maxHelperDepth is ${this.max}). ${refused} It would be ${this.current} levels below this job's first chat. Trying again will not help: do the work in this chat, or report back what is left. A person can change maxHelperDepth in this server's settings.json.`
      : `Running helper limit reached (maxRunningHelpers is ${this.max}). ${refused} This job already has ${this.current} running. Wait for one to finish, or cancel one you no longer need, then try again${this.requested > 1 ? " or ask for fewer" : ""}. You can also do the work in this chat. A person can change maxRunningHelpers in this server's settings.json.`;
  }
}

/** The thread whose agent is making a call that does not itself say so, such as running a schedule. */
export const StartedByAgent = Context.Reference<ThreadId | undefined>(
  "meshrouter/HelperPlaces/StartedByAgent",
  {
    defaultValue: () => undefined,
  },
);

/** Set while the caller already holds the place of the helper it is starting elsewhere. */
export const HelperPlaceHeld = Context.Reference<boolean>(
  "meshrouter/HelperPlaces/HelperPlaceHeld",
  {
    defaultValue: () => false,
  },
);

/** Work that holds a place: a helper thread, or a task whose helper runs in a linked environment. */
export interface HelperHolder {
  readonly threadId: ThreadId;
  /** Set for a remote task, whose `threadId` is the parent's. */
  readonly remoteTaskId?: NodeId;
}

const jobKey = (job: OrchestrationV2HelperJob) => `${job.environmentId ?? ""}/${job.threadId}`;

/** The most jobs remembered as having sent work elsewhere; the oldest are forgotten first. */
const MAX_SENT_JOBS = 1000;
const SentJobsFile = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeSentJobs = Schema.decodeUnknownEffect(SentJobsFile);
const encodeSentJobs = Schema.encodeSync(SentJobsFile);

export interface HelperPlaces {
  /** The job `threadId` belongs to, with the thread's depth in it: 0 for the job's first chat. */
  readonly jobOf: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2HelperJob, ProjectionStoreV2Error>;
  readonly familyJob: (
    threadId: ThreadId,
    family: ReadonlyArray<ThreadId>,
  ) => Effect.Effect<
    {
      readonly job: OrchestrationV2HelperJob;
      readonly jobMembers: ReadonlyArray<{ readonly threadId: ThreadId; readonly depth: number }>;
    },
    ProjectionStoreV2Error
  >;
  /**
   * Threads here with work left for this lead, which runs here unless `environmentId` says. One that
   * ended at a usage limit counts: a handover or its own resume can start it again.
   */
  readonly localWorkingMembers: (
    lead: ThreadId,
    environmentId?: EnvironmentId,
  ) => Effect.Effect<ReadonlyArray<ThreadId>, ProjectionStoreV2Error>;
  readonly beginJobStop: (
    lead: ThreadId,
    environmentId?: EnvironmentId,
  ) => Effect.Effect<Effect.Effect<void>>;
  readonly usage: (threadId: ThreadId) => Effect.Effect<
    | (Effect.Success<ReturnType<ProjectionStoreV2Shape["getJobTokenUsage"]>> & {
        readonly budgetTokens: number;
      })
    | undefined,
    ProjectionStoreV2Error
  >;
  /** Fails when `count` more helpers of `threadId` would pass a limit. Holds nothing. */
  readonly assertRoom: (
    threadId: ThreadId,
    count: number,
  ) => Effect.Effect<void, OrchestratorHelperLimitError | ProjectionStoreV2Error>;
  /** Those of `threadIds` that work, or worked, for the job `lead` leads. */
  readonly inJob: (
    lead: ThreadId,
    environmentId: EnvironmentId | undefined,
    threadIds: ReadonlyArray<ThreadId>,
  ) => Effect.Effect<ReadonlyArray<ThreadId>, ProjectionStoreV2Error>;
  /**
   * Holds a place for a helper of `threadId` that starts in a linked environment, until the effect
   * it returns runs. A task recorded by a command with the id `id` takes the place over.
   */
  readonly hold: (
    id: string,
    threadId: ThreadId,
  ) => Effect.Effect<Effect.Effect<void>, OrchestratorHelperLimitError | ProjectionStoreV2Error>;
  /** Whether the job this chat leads here started a helper in a linked environment. */
  readonly startedElsewhere: (lead: ThreadId) => Effect.Effect<boolean, ProjectionStoreV2Error>;
  /** How many held places were given back unused. No event tells that a job has room again. */
  readonly freed: () => number;
  /**
   * Commits a planned command, refusing first when it starts a helper past a limit. The check and
   * the commit share one lock, so two starts never both take the last place.
   */
  readonly admit: <A, E, R>(
    command: OrchestrationV2ServerCommand,
    events: ReadonlyArray<OrchestrationV2DomainEvent>,
    commit: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | OrchestratorHelperLimitError | ProjectionStoreV2Error, R>;
}

/** Threads the planned events create for an agent, and threads they give work to run. */
const plannedStarts = (events: ReadonlyArray<OrchestrationV2DomainEvent>) => {
  const created = new Map<ThreadId, HelperLink>();
  const working = new Set<ThreadId>();
  for (const event of events) {
    if (event.type === "thread.created") {
      created.set(event.threadId, helperLink(event.payload));
    } else if (event.type === "run.created" || event.type === "run.updated") {
      const { status, queueHeld } = event.payload;
      if (
        status === "preparing" ||
        status === "starting" ||
        status === "running" ||
        status === "waiting" ||
        (status === "queued" && queueHeld !== true)
      )
        working.add(event.threadId);
    }
  }
  return { created, working };
};

/**
 * The small file that keeps which jobs sent work to other computers, so a restart does not forget.
 * A file that cannot be read or written is logged and costs only that memory.
 */
export const makeSentJobsFile = Effect.fn("HelperPlaces.sentJobsFile")(function* (
  filePath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return {
    read: fileSystem.readFileString(filePath).pipe(
      Effect.flatMap(decodeSentJobs),
      Effect.catch((error) =>
        error._tag === "PlatformError" && error.reason._tag === "NotFound"
          ? Effect.succeed<ReadonlyArray<string>>([])
          : Effect.logWarning("Unable to read which jobs sent work to other computers", error).pipe(
              Effect.as<ReadonlyArray<string>>([]),
            ),
      ),
    ),
    write: (jobs: ReadonlyArray<string>) =>
      writeFileStringAtomically({ filePath, contents: encodeSentJobs(jobs) }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.catch((error) =>
          Effect.logWarning("Unable to keep which jobs sent work to other computers", error),
        ),
      ),
  };
});

export const makeHelperPlaces = Effect.fn("HelperPlaces.make")(function* (options: {
  readonly projectionStore: Pick<
    ProjectionStoreV2Shape,
    | "getHelperLinks"
    | "listHelperHolders"
    | "listBackgroundWorkThreads"
    | "getLimitRecoveryCandidates"
    | "getJobTokenBudget"
    | "getJobTokenUsage"
  >;
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
  readonly jobUsageState: EventSinkV2Shape["jobUsageState"];
  /** Keeps the jobs that sent work elsewhere across a restart. */
  readonly sentJobsFile?: Effect.Success<ReturnType<typeof makeSentJobsFile>> | undefined;
}): Effect.fn.Return<HelperPlaces> {
  const { projectionStore, serverSettings, jobUsageState, sentJobsFile } = options;
  const lock = yield* Semaphore.make(1);
  let freed = 0;
  // Helpers being started in a linked environment, whose tasks are recorded here only afterwards.
  const reserved = new Map<string, { readonly job: string; readonly calls: number }>();
  // A thread launched in a linked environment leaves no record here, so its job is remembered.
  const sentJobs = new Set<string>(sentJobsFile === undefined ? [] : yield* sentJobsFile.read);
  /** Called under `lock`, so writes follow one another. */
  const rememberSentJob = (key: string) =>
    Effect.suspend(() => {
      if (sentJobs.has(key)) return Effect.void;
      sentJobs.add(key);
      for (const oldest of sentJobs) {
        if (sentJobs.size <= MAX_SENT_JOBS) break;
        sentJobs.delete(oldest);
      }
      return sentJobsFile === undefined ? Effect.void : sentJobsFile.write([...sentJobs]);
    });
  const stoppingJobs = new Map<string, number>();
  const checkStopping = (key: string, count: number) =>
    stoppingJobs.has(key)
      ? Effect.fail(
          new OrchestratorHelperLimitError({
            limit: "stopping",
            max: 0,
            current: 0,
            requested: count,
          }),
        )
      : Effect.void;

  const jobsOf = Effect.fnUntraced(function* (
    threadIds: Iterable<ThreadId>,
    planned: ReadonlyMap<ThreadId, HelperLink> = new Map(),
  ) {
    const links = new Map<ThreadId, HelperLink>(planned);
    let missing = [...new Set(threadIds)].filter((id) => !links.has(id));
    const follow = (link: HelperLink) =>
      link.startedBy !== null && !links.has(link.startedBy) ? [link.startedBy] : [];
    missing.push(...[...planned.values()].flatMap(follow));
    while (missing.length > 0) {
      const found = yield* projectionStore.getHelperLinks([...new Set(missing)]);
      // A thread whose row is gone ends the walk, so what it started still shares one job.
      for (const id of missing) {
        links.set(id, found.get(id) ?? { startedBy: null, elsewhere: null });
      }
      missing = [...found.values()].flatMap(follow);
    }
    return (threadId: ThreadId): OrchestrationV2HelperJob => {
      let current = threadId;
      let depth = 0;
      const seen = new Set<ThreadId>();
      while (!seen.has(current)) {
        seen.add(current);
        const link = links.get(current);
        if (link?.elsewhere != null)
          return { ...link.elsewhere, depth: link.elsewhere.depth + 1 + depth };
        if (link?.startedBy == null) break;
        current = link.startedBy;
        depth += 1;
      }
      if (links.get(current)?.startedBy != null && seen.has(current)) {
        const path = [...seen];
        const cycle = path.slice(path.indexOf(current));
        const lead = [...cycle].sort()[0]!;
        return { threadId: lead, depth: path.indexOf(lead) };
      }
      return { threadId: current, depth };
    };
  });

  const limits = serverSettings.getSettings.pipe(
    Effect.orDie,
    Effect.map(({ maxHelperDepth, maxRunningHelpers }) => ({ maxHelperDepth, maxRunningHelpers })),
  );

  /** What holds a place in each job, by job: thread ids, remote task ids and reservations. */
  const holdersByJob = Effect.fnUntraced(function* () {
    const holders = yield* projectionStore.listHelperHolders();
    const jobOfThread = yield* jobsOf(holders.map(({ threadId }) => threadId));
    const byJob = new Map<string, Set<string>>();
    const hold = (key: string, holder: string) => {
      const held = byJob.get(key);
      if (held === undefined) byJob.set(key, new Set([holder]));
      else held.add(holder);
    };
    for (const { threadId, remoteTaskId } of holders) {
      const job = jobOfThread(threadId);
      // The job's first chat leads; it is not one of its helpers.
      if (remoteTaskId !== undefined || job.depth > 0) hold(jobKey(job), remoteTaskId ?? threadId);
    }
    for (const [id, { job }] of reserved) hold(job, `reserved:${id}`);
    return byJob;
  });

  const checkDepth = (depth: number, max: number, requested: number) =>
    depth > max
      ? Effect.fail(
          new OrchestratorHelperLimitError({ limit: "depth", max, current: depth, requested }),
        )
      : Effect.void;

  const checkRunning = (current: number, requested: number, max: number) =>
    requested > 0 && current + requested > max
      ? Effect.fail(new OrchestratorHelperLimitError({ limit: "running", max, current, requested }))
      : Effect.void;

  const jobOf: HelperPlaces["jobOf"] = (threadId) =>
    jobsOf([threadId]).pipe(Effect.map((jobOfThread) => jobOfThread(threadId)));

  const budgetFor = (job: OrchestrationV2HelperJob) =>
    job.environmentId === undefined
      ? projectionStore.getJobTokenBudget(job.threadId)
      : Effect.succeed(null);

  const readUsage = Effect.fn("HelperPlaces.readUsage")(function* (threadId: ThreadId) {
    const job = yield* jobOf(threadId);
    const budgetTokens = yield* budgetFor(job);
    if (budgetTokens === null) return undefined;
    const report = yield* projectionStore.getJobTokenUsage(job);
    return { ...report, budgetTokens };
  });
  const reports = new Map<ThreadId, Effect.Success<ReturnType<typeof readUsage>>>();
  let reportRevision = -1;
  const usage: HelperPlaces["usage"] = Effect.fn("HelperPlaces.usage")(function* (threadId) {
    const { hasBudgets, revision } = jobUsageState();
    if (!hasBudgets) return undefined;
    if (reportRevision !== revision) {
      reports.clear();
      reportRevision = revision;
    }
    if (reports.has(threadId)) return reports.get(threadId);
    const report = yield* readUsage(threadId);
    if (reportRevision === revision) reports.set(threadId, report);
    return report;
  });

  const checkBudget = Effect.fn("HelperPlaces.checkBudget")(function* (
    job: OrchestrationV2HelperJob,
    requested: number,
  ) {
    if (!jobUsageState().hasBudgets) return;
    const budget = yield* budgetFor(job);
    if (budget === null) return;
    const { usedTokens } = yield* projectionStore.getJobTokenUsage(job);
    if (usedTokens >= budget)
      return yield* new OrchestratorHelperLimitError({
        limit: "tokens",
        max: budget,
        current: usedTokens,
        requested,
      });
  });

  const assertRoom: HelperPlaces["assertRoom"] = Effect.fn("HelperPlaces.assertRoom")(
    function* (threadId, count) {
      const { maxHelperDepth, maxRunningHelpers } = yield* limits;
      const job = yield* jobOf(threadId);
      yield* checkStopping(jobKey(job), count);
      yield* checkDepth(job.depth + 1, maxHelperDepth, count);
      if (count > 0) yield* checkBudget(job, count);
      const held = (yield* holdersByJob()).get(jobKey(job))?.size ?? 0;
      yield* checkRunning(held, count, maxRunningHelpers);
    },
  );

  const admitStarts = Effect.fnUntraced(function* (
    created: ReadonlyMap<ThreadId, HelperLink>,
    working: ReadonlySet<ThreadId>,
  ) {
    const { maxHelperDepth, maxRunningHelpers } = yield* limits;
    const jobOfThread = yield* jobsOf(working, created);
    const checked = new Set<string>();
    for (const threadId of created.keys()) {
      const job = jobOfThread(threadId);
      yield* checkStopping(jobKey(job), 1);
      yield* checkDepth(job.depth, maxHelperDepth, 1);
      if (job.depth > 0 && !checked.has(jobKey(job))) {
        yield* checkBudget(job, created.size);
        checked.add(jobKey(job));
      }
    }
    const helpers = [...working].filter((threadId) => jobOfThread(threadId).depth > 0);
    if (helpers.length === 0) return;
    const byJob = yield* holdersByJob();
    const starting = new Map<string, number>();
    for (const threadId of helpers) {
      const job = jobOfThread(threadId);
      const key = jobKey(job);
      yield* checkStopping(key, 1);
      const held = byJob.get(key);
      // A helper that already holds a place keeps it for its next turn.
      if (held?.has(threadId) === true) continue;
      if (!checked.has(key)) {
        yield* checkBudget(job, helpers.length);
        checked.add(key);
      }
      const requested = (starting.get(key) ?? 0) + 1;
      starting.set(key, requested);
      yield* checkRunning(held?.size ?? 0, requested, maxRunningHelpers);
    }
  });

  return {
    jobOf,
    familyJob: Effect.fn("HelperPlaces.familyJob")(function* (threadId, family) {
      const lookup = yield* jobsOf([threadId, ...family]);
      const job = lookup(threadId);
      return {
        job,
        jobMembers: family.flatMap((id) => {
          const member = lookup(id);
          return jobKey(member) === jobKey(job) ? [{ threadId: id, depth: member.depth }] : [];
        }),
      };
    }),
    localWorkingMembers: Effect.fn("HelperPlaces.localWorkingMembers")(
      function* (lead, environmentId) {
        const holders = yield* projectionStore.listHelperHolders();
        const { autoResumeLimitedThreads } = yield* serverSettings.getSettings.pipe(Effect.orDie);
        const resumes = {
          now: yield* DateTime.now,
          autoResume: autoResumeLimitedThreads,
          snooze: false,
        };
        const atLimit = [
          ...(yield* projectionStore.getLimitRecoveryCandidates({
            ...resumes,
            activeLimitsOnly: true,
          })),
          ...(yield* projectionStore.getLimitRecoveryCandidates({
            ...resumes,
            includePendingResumes: true,
          })),
        ];
        const ids = [
          ...new Set([
            ...holders.map((holder) => holder.threadId),
            // Stop must reach these too; they hold no helper place.
            ...(yield* projectionStore.listBackgroundWorkThreads()),
            ...atLimit.map((thread) => thread.id),
          ]),
        ];
        const jobOfThread = yield* jobsOf(ids);
        return ids
          .filter((id) => {
            const job = jobOfThread(id);
            return (
              job.environmentId === environmentId &&
              job.threadId === lead &&
              !(environmentId === undefined && id === lead)
            );
          })
          .sort((a, b) => jobOfThread(a).depth - jobOfThread(b).depth);
      },
    ),
    inJob: Effect.fn("HelperPlaces.inJob")(function* (lead, environmentId, threadIds) {
      const jobOfThread = yield* jobsOf(threadIds);
      return threadIds.filter((id) => {
        const job = jobOfThread(id);
        return job.environmentId === environmentId && job.threadId === lead;
      });
    }),
    beginJobStop: (lead, environmentId) =>
      lock.withPermit(
        Effect.sync(() => {
          const key = jobKey({
            threadId: lead,
            depth: 0,
            ...(environmentId === undefined ? {} : { environmentId }),
          });
          stoppingJobs.set(key, (stoppingJobs.get(key) ?? 0) + 1);
          return lock.withPermit(
            Effect.sync(() => {
              const remaining = (stoppingJobs.get(key) ?? 1) - 1;
              if (remaining === 0) stoppingJobs.delete(key);
              else stoppingJobs.set(key, remaining);
            }),
          );
        }),
      ),
    usage,
    assertRoom,
    startedElsewhere: Effect.fn("HelperPlaces.startedElsewhere")(function* (lead) {
      const key = jobKey({ threadId: lead, depth: 0 });
      if (sentJobs.has(key)) return true;
      const remote = (yield* projectionStore.listHelperHolders()).filter(
        ({ remoteTaskId }) => remoteTaskId !== undefined,
      );
      const jobOfThread = yield* jobsOf(remote.map(({ threadId }) => threadId));
      return remote.some(({ threadId }) => jobKey(jobOfThread(threadId)) === key);
    }),
    freed: () => freed,
    hold: Effect.fn("HelperPlaces.hold")(function* (id, threadId) {
      yield* lock.withPermit(
        Effect.gen(function* () {
          // The same call made twice at once starts one helper.
          const held = reserved.get(id);
          if (held === undefined) yield* assertRoom(threadId, 1);
          const job = held?.job ?? jobKey(yield* jobOf(threadId));
          yield* rememberSentJob(job);
          reserved.set(id, { job, calls: (held?.calls ?? 0) + 1 });
        }),
      );
      return Effect.sync(() => {
        const held = reserved.get(id);
        if (held === undefined) return;
        if (held.calls === 1) {
          reserved.delete(id);
          freed += 1;
        } else reserved.set(id, { ...held, calls: held.calls - 1 });
      });
    }),
    admit: Effect.fnUntraced(function* (command, events, commit) {
      // The task takes over the place reserved before its helper started there.
      if (command.type === "delegated_task.remote.request") {
        return yield* lock.withPermit(
          commit.pipe(Effect.tap(() => Effect.sync(() => reserved.delete(command.commandId)))),
        );
      }
      const { created, working } = plannedStarts(events);
      const startsHelper = [...created.values()].some(
        ({ startedBy, elsewhere }) => startedBy !== null || elsewhere !== null,
      );
      // A person's message, a wake with a helper's result and a turn continued after a restart are
      // never refused: they go on with work this job already has.
      const agentAsks =
        (yield* DispatchModeLimit) !== undefined ||
        (yield* StartedByAgent) !== undefined ||
        (command.type === "message.dispatch" &&
          ((command.createdBy === "agent" && command.creationSource === "mcp") ||
            (command.createdBy === "agent" &&
              // A resume or handover by the server itself, after a usage limit.
              (command.usageLimitContinuationOfRunId !== undefined ||
                command.manualContinuationOfRunId !== undefined))));
      if (!startsHelper && (!agentAsks || working.size === 0)) return yield* commit;
      return yield* lock.withPermit(admitStarts(created, working).pipe(Effect.andThen(commit)));
    }),
  };
});
