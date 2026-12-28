import { assert, describe, it } from "@effect/vitest";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

describe("Spec: Server Restart Continuation & Recovery", () => {
  const autoContinueStory = Story.make({
    name: "restart-continuation-on",
    continueThreadsAfterServerUpdate: true,
  });

  const noContinueStory = Story.make({
    name: "restart-continuation-off",
    continueThreadsAfterServerUpdate: false,
  });

  it.effect(
    "cancels an interrupted turn on startup and automatically continues it when enabled",
    () => {
      const t1 = Thread.ref("restart-auto");
      return autoContinueStory(
        Story.runningTurn(t1, "refactor parser"),

        // Server restarts while turn is running -> old run is cancelled, continuation turn starts.
        Story.reconcile("startup"),
        Story.turnStarts(t1),
        Story.emit(Provider.turnCompleted(t1)),

        Story.runs(t1, ["cancelled", "completed"]),
      );
    },
  );

  it.effect("starts no more helpers than allowed in a job that was full at a restart", () => {
    const parent = Thread.ref("restart-full-parent");
    const helper = Thread.ref("restart-full-helper");
    const full = Story.make({
      name: "restart-full-job",
      continueThreadsAfterServerUpdate: true,
      settings: { maxRunningHelpers: 1 },
    });
    return full(
      Story.runningTurn(parent, "coordinate tasks"),
      Story.when(Thread.delegate(parent, "first helper", { as: helper })),
      Story.turnStarts(helper, /first helper/),

      Story.restart(),
      Story.call(Provider.startTurn, { threadId: parent }),
      Story.succeed(Provider.startTurn),
      Story.call(Provider.startTurn, { threadId: helper }),
      Story.succeed(Provider.startTurn),

      // The continued helper still holds the job's only place.
      Story.when(Thread.delegate(parent, "one too many")),
      Story.rejected("OrchestratorHelperLimitError"),
      Story.projection(parent, (p) => assert.equal(p.subagents.length, 1)),
    );
  });

  // regression: #63041 the scheduled retry was refused because the dropped turn had ended
  it.effect(
    "starts a continuation again after its provider turn failed with a dropped prompt",
    () => {
      const t1 = Thread.ref("restart-dropped-prompt");
      return autoContinueStory(
        Story.runningTurn(t1, "refactor parser"),
        Story.reconcile("startup"),
        Story.turnStarts(t1),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "The provider timed out.",
            class: "transport_error",
            promptDropped: true,
          }),
        ),
        Story.runs(t1, ["cancelled", "failed"]),

        Story.advance("61 seconds"),
        Story.turnStarts(t1),
        Story.runs(t1, ["cancelled", "failed", "running"]),
      );
    },
  );

  it.effect("cancels an interrupted turn without continuing when continuation is disabled", () => {
    const t1 = Thread.ref("restart-disabled");
    return noContinueStory(
      Story.runningTurn(t1, "refactor parser"),

      // Server restarts with continuation disabled -> cancelled, no new startTurn.
      Story.reconcile("startup"),
      Story.runs(t1, ["cancelled"]),
    );
  });

  it.effect(
    "upgrades a cut blocking delegate_task to completionWake=always so it wakes its parent",
    () => {
      const parent = Thread.ref("cut-blocking-parent");
      const waited = Thread.ref("cut-blocking-waited");
      const asyncTask = Thread.ref("cut-blocking-async");
      return autoContinueStory(
        Story.runningTurn(parent, "coordinate tasks"),
        Story.when(
          Thread.delegate(parent, "blocking child", {
            as: waited,
            completionWake: "settled_only",
          }),
        ),
        Story.turnStarts(waited, /blocking child/),

        Story.when(
          Thread.delegate(parent, "async child", {
            as: asyncTask,
            completionWake: "always",
          }),
        ),
        Story.turnStarts(asyncTask, /async child/),

        // Restart cuts parent and both children; blocking child is upgraded to wake its parent.
        Story.reconcile("startup"),
        Story.projection(parent, (p) => {
          const waitedTask = p.subagents.find((task) => task.prompt === "blocking child");
          const asyncSub = p.subagents.find((task) => task.prompt === "async child");
          assert.equal(waitedTask?.completionWake, "always");
          assert.equal(asyncSub?.completionWake, "always");
        }),

        // Answer continuations spawned by startup recovery.
        Story.call(Provider.startTurn, { threadId: parent }),
        Story.succeed(Provider.startTurn),
        Story.call(Provider.startTurn, { threadId: waited }),
        Story.succeed(Provider.startTurn),
        Story.call(Provider.startTurn, { threadId: asyncTask }),
        Story.succeed(Provider.startTurn),
      );
    },
  );

  it.effect(
    "continues a cut run ahead of queued follow-ups, leaving queued follow-ups held",
    () => {
      const t1 = Thread.ref("restart-queued");
      return autoContinueStory(
        Story.runningTurn(t1, "first task"),
        Story.when(Thread.queue(t1, "queued follow-up")),
        Story.runs(t1, ["running", "queued"]),

        // Restart cancels run 1 and runs continuation FIRST while keeping the queued follow-up held.
        Story.reconcile("startup"),
        Story.turnStarts(t1),
        Story.emit(Provider.turnCompleted(t1)),

        Story.projection(t1, (p) => {
          const queued = p.runs.find((r) => r.status === "queued");
          assert.isDefined(queued);
          assert.isTrue(queued.queueHeld);
        }),
      );
    },
  );

  it.effect("does not continue a run the user already asked to stop before the restart", () => {
    const t1 = Thread.ref("restart-after-stop");
    return autoContinueStory(
      Story.runningTurn(t1, "stop me before restart"),
      Story.when(Thread.stop(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),

      // Process dies while interruptTurn is in flight; startup recovery must NOT resume the stopped run.
      Story.reconcile("startup", { abortInFlightCalls: true }),
      Story.projection(t1, (p) => {
        assert.equal(p.runs.length, 1);
        assert.notEqual(p.runs[0]?.status, "running");
      }),
    );
  });

  it.effect(
    "stops auto-continuing after 3 consecutive process losses even across 22+ minutes",
    () => {
      const t1 = Thread.ref("restart-process-loss-cap");
      return autoContinueStory(
        Story.runningTurn(t1, "long running job"),

        Story.advance("8 minutes"),
        Story.reconcile("startup"),
        Story.turnStarts(t1),
        Story.advance("8 minutes"),
        Story.reconcile("startup"),
        Story.turnStarts(t1),
        Story.advance("8 minutes"),
        Story.reconcile("startup"),
        Story.turnStarts(t1),

        // The 4th process loss exceeds the continuation cap even outside the 5m loop window.
        Story.advance("8 minutes"),
        Story.reconcile("startup"),
        Story.runs(t1, ["cancelled", "cancelled", "cancelled", "cancelled"]),
      );
    },
  );
});

describe("Spec: Provider Runtime Recovery", () => {
  const story = Story.make({
    name: "runtime-recovery",
    continueThreadsAfterServerUpdate: false,
  });

  it.effect(
    "cancels in-flight runs, expires live runtime requests, and stops persisted sessions idempotently on process loss",
    () => {
      const t1 = Thread.ref("recovery-live-request");
      let eventsAfterFirstReconcile = 0;
      return story(
        Story.runningTurn(t1, "run migration"),
        Story.emit(Provider.approvalRequest(t1, { id: "approval-lost" })),
        Story.emit(Provider.userInputRequest(t1, { id: "question-lost" })),

        Story.reconcile("startup"),
        Story.events(t1, (events) => {
          eventsAfterFirstReconcile = events.length;
        }),
        Story.reconcile("startup"),
        Story.events(t1, (events) => {
          assert.equal(events.length, eventsAfterFirstReconcile);
        }),
        Story.runs(t1, ["cancelled"]),
        Story.projection(t1, (p) => {
          const byId = new Map<string, (typeof p.runtimeRequests)[number]>(
            p.runtimeRequests.map((req) => [req.id, req]),
          );
          assert.equal(byId.get("approval-lost")?.status, "expired");
          assert.equal(byId.get("approval-lost")?.responseCapability.type, "not_resumable");
          assert.equal(byId.get("question-lost")?.status, "expired");
          assert.equal(byId.get("question-lost")?.responseCapability.type, "not_resumable");
          assert.isTrue(p.providerSessions.every((session) => session.status === "stopped"));
        }),
      );
    },
  );

  it.effect("shows a background approval where it was asked and closes it on restart", () => {
    const t1 = Thread.ref("recovery-background-approval");
    return story(
      Story.runningTurn(t1, "clean up in the background"),
      Story.when(Thread.queue(t1, "next")),
      Story.when(Thread.queue(t1, "last")),
      Story.emit(Provider.approvalRequest(t1, { id: "background", background: true })),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "next"),
      Story.projection(t1, (p) => {
        assert.equal(p.runtimeRequests[0]?.status, "pending");
        // Clients drop a new item that sorts before the history they loaded, and a queued run's
        // place is still to come.
        const order = p.turnItems.flatMap((item) =>
          item.type === "user_message" || item.type === "approval_request" ? [item.type] : [],
        );
        assert.deepEqual(order, ["user_message", "approval_request", "user_message"]);
      }),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "last"),
      Story.emit(Provider.turnCompleted(t1)),

      Story.reconcile("startup"),
      Story.projection(t1, (p) => {
        const card = p.turnItems.find((item) => item.type === "approval_request");
        assert.equal(p.runtimeRequests[0]?.status, "expired");
        assert.equal(card?.status, "cancelled");
        assert.equal(p.nodes.find((node) => node.id === card?.nodeId)?.status, "cancelled");
      }),
    );
  });

  it.effect("preserves async message-backed questions across startup and shutdown recovery", () => {
    const t1 = Thread.ref("recovery-async-question");
    return story(
      Story.runningTurn(t1, "ask async question"),
      Story.emit(Provider.userInputRequest(t1, { id: "async-q-1", responseMode: "message" })),
      Story.emit(Provider.turnCompleted(t1)),

      // Both shutdown and startup recovery keep async message-backed questions pending.
      Story.reconcile("shutdown"),
      Story.advance("1 second"),
      Story.reconcile("startup"),
      Story.projection(t1, (p) => {
        const question = p.runtimeRequests.find((req) => req.id === "async-q-1");
        assert.isDefined(question);
        assert.equal(question.status, "pending");
        assert.equal(question.responseCapability.type, "message");
      }),
    );
  });

  it.effect(
    "terminalizes stale running background commands on settled runs during recovery",
    () => {
      const t1 = Thread.ref("recovery-stale-bg");
      return story(
        Story.runningTurn(t1, "start background watcher"),
        Story.emit(
          Provider.commandItem(t1, {
            id: "bg-cmd-stale",
            command: "npm run watch",
            status: "running",
          }),
        ),
        Story.emit(Provider.turnCompleted(t1)),

        Story.reconcile("startup"),
        Story.projection(t1, (p) => {
          const cmd = p.turnItems.find((item) => item.id === "bg-cmd-stale");
          assert.isDefined(cmd);
          assert.notEqual(cmd.status, "running");
        }),
      );
    },
  );

  it.effect(
    "leaves delegated tasks on a settled parent to their own child threads after process loss",
    () => {
      const parent = Thread.ref("recovery-deleg-parent");
      const child = Thread.ref("recovery-deleg-child");
      return story(
        Story.runningTurn(parent, "spawn worker"),
        Story.when(Thread.delegate(parent, "child job", { as: child, completionWake: "always" })),
        Story.turnStarts(child, /child job/),
        Story.emit(Provider.turnCompleted(parent)),

        // Startup recovery cancels the child's run, which settles the child and wakes the parent.
        Story.reconcile("startup"),
        Story.turnStarts(parent),
        Story.emit(Provider.turnCompleted(parent)),
        Story.runs(child, ["cancelled"]),
        Story.projection(parent, (p) => {
          assert.equal(p.runs[0]?.status, "completed");
          assert.notEqual(p.subagents[0]?.status, "running");
        }),
      );
    },
  );

  it.effect("holds queued messages across process loss until explicitly resumed", () => {
    const t1 = Thread.ref("recovery-queued-hold");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "queued-after-crash")),

      Story.reconcile("startup"),
      Story.runs(t1, ["cancelled", "queued:held"]),

      Story.when(Thread.resumeQueue(t1)),
      Story.turnStarts(t1, "queued-after-crash"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["cancelled", "completed"]),
    );
  });

  it.effect("settles a native subagent's child thread when its provider process is gone", () => {
    const parent = Thread.ref("recovery-native-subagent-parent");
    const child = Thread.ref("recovery-native-subagent-child");
    return story(
      Story.runningTurn(parent, "audit adapters in background"),
      Story.emit(
        Provider.nativeChild(parent, {
          child,
          status: "running",
        }),
      ),
      Story.emit(Provider.turnCompleted(parent, { childTurnsContinue: true })),

      Story.reconcile("startup"),
      Story.projection(parent, (p) => {
        const subagent = p.subagents[0];
        assert.isDefined(subagent);
        assert.notEqual(subagent.status, "running");
      }),
      Story.projection(child, (p) => {
        assert.isTrue(p.nodes.every((node) => node.status !== "running"));
        assert.isTrue(p.turnItems.every((item) => item.status !== "running"));
      }),
    );
  });
});

describe("Regressions: Restart Continuation", () => {
  const autoContinueStory = Story.make({
    name: "restart-continuation-regressions",
    continueThreadsAfterServerUpdate: true,
  });

  it.effect(
    "[PR #27222] chains continuation across repeated restarts and never duplicates or cancels a completed run",
    () => {
      const t1 = Thread.ref("chained-restart-cont");
      return autoContinueStory(
        Story.runningTurn(t1, "long analysis"),

        // First restart -> continuation #1 starts and is running when a second restart hits.
        Story.reconcile("startup"),
        Story.turnStarts(t1),

        // Second restart -> server chains continuation #2 cleanly and completes.
        Story.advance("1 second"),
        Story.reconcile("startup"),
        Story.turnStarts(t1),
        Story.emit(Provider.turnCompleted(t1)),

        // Shutdown/startup after completion never cancels or duplicates the completed run.
        Story.advance("1 second"),
        Story.reconcile("shutdown"),
        Story.advance("1 second"),
        Story.reconcile("startup"),
        Story.runs(t1, ["cancelled", "cancelled", "completed"]),
      );
    },
  );
});

describe("Spec: Helper Recovery After A Server Restart", () => {
  const lead = Thread.ref("restart-lead");
  const helper = Thread.ref("restart-helper");

  const helperStarting = [
    Story.runningTurn(lead, "split the work"),
    Story.when(Thread.delegate(lead, "check the parser", { as: helper })),
    Story.call(Provider.startTurn, { threadId: helper, text: /check the parser/ }),
  ].flat();
  const helperAccepted = [
    Story.succeed(Provider.startTurn),
    Story.emit(Provider.turnRunning(helper)),
  ];
  const leadWaits = Story.emit(Provider.turnCompleted(lead));
  /** The lead has a turn of its own, so the helper's news arrives while it is busy. */
  const leadBusy = [...helperStarting, ...helperAccepted];
  const leadIdle = [...leadBusy, leadWaits];
  /** The lead's delegate_task call is still waiting for the helper. */
  const leadBlocked = [
    Story.runningTurn(lead, "split the work"),
    Story.when(
      Thread.delegate(lead, "check the parser", { as: helper, completionWake: "settled_only" }),
    ),
    Story.turnStarts(helper, /check the parser/),
  ].flat();
  const helperFinishes = [
    Story.emit(Provider.assistantMessage(helper, "PARSER_CHECKED")),
    Story.emit(Provider.turnCompleted(helper)),
  ];
  const helperAsks = Story.emit(
    Provider.userInputRequest(helper, { id: "question", question: "Which parser?" }),
  );
  const leadTurn = (text: RegExp) =>
    [Story.turnStarts(lead, text), Story.emit(Provider.turnCompleted(lead))].flat();
  const told = (status: "completed" | "cancelled") =>
    Story.projection(lead, (projection) => {
      assert.deepEqual(
        projection.subagents.map((task) => [task.status, task.completionDelivery?.state]),
        [[status, "delivered"]],
      );
    });
  const steersLead = (delegatedCompletion: boolean) =>
    Story.call(Provider.steerTurn, { threadId: lead, delegatedCompletion });

  for (const continues of [true, false]) {
    const story = Story.make({
      name: `helper-restart-${continues ? "continues" : "ends"}`,
      continueThreadsAfterServerUpdate: continues,
    });
    const leadContinues = continues ? leadTurn(/Continue where you left off/) : [];

    describe(continues ? "when cut turns continue" : "when cut turns stay cancelled", () => {
      for (const restart of ["crash", "clean"] as const) {
        // Every story restarts once more, and an unexpected turn at any point fails it.
        const settled = (status: "completed" | "cancelled") => [
          told(status),
          Story.advance("1 minute"),
          Story.restart(restart),
          told(status),
        ];

        it.effect(`settles a helper that was starting (${restart})`, () =>
          story(
            helperStarting,
            leadWaits,
            Story.restart(restart),
            continues ? [Story.turnStarts(helper, /check the parser/), helperFinishes].flat() : [],
            leadTurn(continues ? /PARSER_CHECKED/ : /Delegated task .*cancelled/s),
            settled(continues ? "completed" : "cancelled"),
          ),
        );

        it.effect(`settles a helper that was running (${restart})`, () =>
          story(
            leadIdle,
            Story.restart(restart),
            continues
              ? [Story.turnStarts(helper, /Continue where you left off/), helperFinishes].flat()
              : [],
            leadTurn(continues ? /PARSER_CHECKED/ : /Delegated task .*cancelled/s),
            settled(continues ? "completed" : "cancelled"),
            Story.runs(helper, continues ? ["cancelled", "completed"] : ["cancelled"]),
          ),
        );

        it.effect(`cancels a helper that was waiting for an approval (${restart})`, () =>
          story(
            leadIdle,
            Story.emit(Provider.approvalRequest(helper, { id: "approval" })),
            Story.restart(restart),
            leadTurn(/Delegated task .*cancelled/s),
            settled("cancelled"),
            Story.runs(helper, ["cancelled"]),
          ),
        );

        for (const [point, before, after] of [
          ["its lead had read", [leadIdle, helperAsks, leadTurn(/blocked on a question/)], []],
          [
            "whose wake was starting",
            [
              leadIdle,
              helperAsks,
              Story.call(Provider.startTurn, { threadId: lead, text: /blocked on a question/ }),
            ],
            leadTurn(/blocked on a question/),
          ],
          [
            "whose wake was running",
            [leadIdle, helperAsks, Story.turnStarts(lead, /blocked on a question/)],
            continues ? leadContinues : leadTurn(/blocked on a question/),
          ],
          [
            "whose wake was being steered",
            [leadBusy, helperAsks, steersLead(false)],
            [leadContinues, leadTurn(/blocked on a question/)],
          ],
          [
            "whose wake was queued",
            [
              leadBusy,
              helperAsks,
              steersLead(false),
              Story.fail(Provider.steerTurn, Provider.steerDeclined()),
              Story.runs(lead, ["running", "queued"]),
            ],
            [leadContinues, leadTurn(/blocked on a question/)],
          ],
          [
            "its lead was blocked on",
            [leadBlocked, helperAsks],
            [leadContinues, leadTurn(/blocked on a question/)],
          ],
        ] as const) {
          it.effect(`keeps a question ${point} (${restart})`, () =>
            story(
              before.flat(2),
              Story.restart(restart),
              after.flat(),
              Story.runs(helper, ["cancelled"]),
              // The question outlives a second restart, and its lead is not told of it again.
              Story.restart(restart),
              Story.when(
                Thread.respond(helper, "question", { answers: { answer: "the new one" } }),
              ),
              Story.turnStarts(helper, /the new one/),
              helperFinishes,
              leadTurn(/PARSER_CHECKED/),
              settled("completed"),
              Story.runs(helper, ["cancelled", "completed"]),
            ),
          );
        }

        for (const [point, before, after] of [
          [
            "its lead's wake was starting",
            [
              leadIdle,
              helperFinishes,
              Story.call(Provider.startTurn, { threadId: lead, text: /PARSER_CHECKED/ }),
            ],
            leadTurn(/PARSER_CHECKED/),
          ],
          [
            "its lead's wake was running",
            [leadIdle, helperFinishes, Story.turnStarts(lead, /PARSER_CHECKED/)],
            continues ? leadContinues : leadTurn(/PARSER_CHECKED/),
          ],
          [
            "its lead's wake was being steered",
            [leadBusy, helperFinishes, steersLead(true)],
            [leadContinues, leadTurn(/PARSER_CHECKED/)],
          ],
          [
            "its lead's wake was queued",
            [
              leadBusy,
              helperFinishes,
              steersLead(true),
              Story.fail(Provider.steerTurn, Provider.steerDeclined()),
              Story.runs(lead, ["running", "queued"]),
            ],
            [leadContinues, leadTurn(/PARSER_CHECKED/)],
          ],
          [
            "its lead was blocked on it",
            [leadBlocked, helperFinishes],
            [leadContinues, leadTurn(/PARSER_CHECKED/)],
          ],
        ] as const) {
          it.effect(`delivers a result that finished as ${point} (${restart})`, () =>
            story(
              before.flat(2),
              Story.restart(restart),
              after.flat(),
              settled("completed"),
              Story.runs(helper, ["completed"]),
            ),
          );
        }
      }
    });
  }
});
