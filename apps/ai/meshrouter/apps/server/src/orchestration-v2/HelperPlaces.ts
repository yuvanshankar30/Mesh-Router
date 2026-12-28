import type { NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2HelperJob,
  OrchestrationV2ServerCommand,
} from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type * as ServerSettings from "../serverSettings.ts";
import { DispatchModeLimit } from "./DispatchModeLimit.ts";
import type { ProjectionStoreV2Error, ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/** An agent asked for one more helper than its job may have, or for one nested too deep. */
export class OrchestratorHelperLimitError extends Schema.TaggedError<OrchestratorHelperLimitError>()(
  "OrchestratorHelperLimitError",
  {
    limit: Schema.Literals(["depth", "running"]),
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
    return this.limit === "depth"
      ? `Helper depth limit reached (maxHelperDepth is ${this.max}). ${refused} It would be ${this.current} levels below this job's first chat. Trying again will not help: do the work in this chat, or report back what is left. A person can change maxHelperDepth in this server's settings.json.`
      : `Running helper limit reached (maxRunningHelpers is ${this.max}). ${refused} This job already has ${this.current} running. Wait for one to finish, or cancel one you no longer need, then try again${this.requested > 1 ? " or ask for fewer" : ""}. You can also do the work in this chat. A person can change maxRunningHelpers in this server's settings.json.`;
  }
}

/** The thread whose agent is making a call that does not itself say so, such as running a schedule. */
export const StartedByAgent = Context.Reference<ThreadId | undefined>(
  "t3/HelperPlaces/StartedByAgent",
  {
    defaultValue: () => undefined,
  },
);

/** Set while the caller already holds the place of the helper it is starting elsewhere. */
export const HelperPlaceHeld = Context.Reference<boolean>("t3/HelperPlaces/HelperPlaceHeld", {
  defaultValue: () => false,
});

/** What places a thread in a job, read from its stored row or from the event that creates it. */
export interface HelperLink {
  /** The thread here whose agent started this one, if one did. */
  readonly startedBy: ThreadId | null;
  /** For a thread a linked environment's agent started: that job, at the depth of its caller. */
  readonly elsewhere: OrchestrationV2HelperJob | null;
}

/** Work that holds a place: a helper thread, or a task whose helper runs in a linked environment. */
export interface HelperHolder {
  readonly threadId: ThreadId;
  /** Set for a remote task, whose `threadId` is the parent's. */
  readonly remoteTaskId?: NodeId;
}

/**
 * A subagent belongs to its parent's job and a launched thread to its launcher's. So does a fork an
 * agent made; a person's fork, or a person's own thread, is the first chat of a new job.
 */
export const helperLink = (
  thread: Pick<
    OrchestrationV2AppThread,
    "lineage" | "createdBy" | "launchedFrom" | "delegatedFrom" | "helperJob"
  >,
): HelperLink => {
  const { lineage, launchedFrom, delegatedFrom, helperJob } = thread;
  if (
    lineage.relationshipToParent === "subagent" ||
    (lineage.relationshipToParent === "fork" && thread.createdBy === "agent")
  )
    return { startedBy: lineage.parentThreadId, elsewhere: null };
  if (helperJob != null) return { startedBy: null, elsewhere: helperJob };
  // An older linked environment names only the calling thread, so its job is taken to start there.
  const caller = delegatedFrom ?? launchedFrom;
  if (caller == null) return { startedBy: null, elsewhere: null };
  return caller.environmentId === undefined
    ? { startedBy: caller.threadId, elsewhere: null }
    : {
        startedBy: null,
        elsewhere: { environmentId: caller.environmentId, threadId: caller.threadId, depth: 0 },
      };
};

const jobKey = (job: OrchestrationV2HelperJob) => `${job.environmentId ?? ""}/${job.threadId}`;

export interface HelperPlaces {
  /** The job `threadId` belongs to, with the thread's depth in it: 0 for the job's first chat. */
  readonly jobOf: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2HelperJob, ProjectionStoreV2Error>;
  /** Fails when `count` more helpers of `threadId` would pass a limit. Holds nothing. */
  readonly assertRoom: (
    threadId: ThreadId,
    count: number,
  ) => Effect.Effect<void, OrchestratorHelperLimitError | ProjectionStoreV2Error>;
  /**
   * Holds a place for a helper of `threadId` that starts in a linked environment, until the effect
   * it returns runs. A task recorded by a command with the id `id` takes the place over.
   */
  readonly hold: (
    id: string,
    threadId: ThreadId,
  ) => Effect.Effect<Effect.Effect<void>, OrchestratorHelperLimitError | ProjectionStoreV2Error>;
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

export const makeHelperPlaces = Effect.fn("HelperPlaces.make")(function* (options: {
  readonly projectionStore: Pick<ProjectionStoreV2Shape, "getHelperLinks" | "listHelperHolders">;
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
}): Effect.fn.Return<HelperPlaces> {
  const { projectionStore, serverSettings } = options;
  const lock = yield* Semaphore.make(1);
  let freed = 0;
  // Helpers being started in a linked environment, whose tasks are recorded here only afterwards.
  const reserved = new Map<string, { readonly job: string; readonly calls: number }>();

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

  const assertRoom: HelperPlaces["assertRoom"] = Effect.fn("HelperPlaces.assertRoom")(
    function* (threadId, count) {
      const { maxHelperDepth, maxRunningHelpers } = yield* limits;
      const job = yield* jobOf(threadId);
      yield* checkDepth(job.depth + 1, maxHelperDepth, count);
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
    for (const threadId of created.keys()) {
      yield* checkDepth(jobOfThread(threadId).depth, maxHelperDepth, 1);
    }
    const helpers = [...working].filter((threadId) => jobOfThread(threadId).depth > 0);
    if (helpers.length === 0) return;
    const byJob = yield* holdersByJob();
    const starting = new Map<string, number>();
    for (const threadId of helpers) {
      const key = jobKey(jobOfThread(threadId));
      const held = byJob.get(key);
      // A helper that already holds a place keeps it for its next turn.
      if (held?.has(threadId) === true) continue;
      const requested = (starting.get(key) ?? 0) + 1;
      starting.set(key, requested);
      yield* checkRunning(held?.size ?? 0, requested, maxRunningHelpers);
    }
  });

  return {
    jobOf,
    assertRoom,
    freed: () => freed,
    hold: Effect.fn("HelperPlaces.hold")(function* (id, threadId) {
      yield* lock.withPermit(
        Effect.gen(function* () {
          // The same call made twice at once starts one helper.
          const held = reserved.get(id);
          if (held === undefined) yield* assertRoom(threadId, 1);
          const job = held?.job ?? jobKey(yield* jobOf(threadId));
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
              command.usageLimitContinuationOfRunId !== undefined)));
      if (!startsHelper && (!agentAsks || working.size === 0)) return yield* commit;
      return yield* lock.withPermit(admitStarts(created, working).pipe(Effect.andThen(commit)));
    }),
  };
});
