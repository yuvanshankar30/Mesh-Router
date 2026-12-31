import {
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@meshrouter/contracts/auth";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@meshrouter/contracts/environment";
import { WS_METHODS } from "@meshrouter/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as EnvironmentSessions from "../src/state/environmentSessions.ts";
import type { ClientStoryState } from "../testkit/story/Runner.ts";
import * as Story from "../testkit/story/Story.ts";

const { Connection } = Story;

const COMMAND = WS_METHODS.scheduledTasksDelete;

/** A computer behind the gate, and how it answers the reads that go beside its socket. */
function gateComputer(id: string) {
  const box = Story.Host.define(id, { label: "Studio", httpBaseUrl: "https://gate.example.test" });
  const answers = {
    delay: "0 millis" as Duration.Input,
    off: false,
    authenticated: true,
    scopes: [
      AuthOrchestrationReadScope,
      AuthOrchestrationOperateScope,
    ] as ReadonlyArray<AuthEnvironmentScope>,
    descriptor: {} as Record<string, unknown>,
  };
  const reads = { descriptor: 0, session: 0 };
  const serve = Story.do("the gate passes this computer's reads on", (state) => {
    const host = state.host(box);
    host.setHttpPatternHandler(
      "gate",
      (pathname) => pathname.startsWith(`/env/${id}/`),
      ({ url }) =>
        Effect.gen(function* () {
          const isSession = url.pathname.endsWith("/api/auth/session");
          reads[isSession ? "session" : "descriptor"] += 1;
          yield* Effect.sleep(answers.delay);
          if (answers.off) return Response.json({ error: "computer_offline" }, { status: 503 });
          return Response.json(
            isSession
              ? {
                  authenticated: answers.authenticated,
                  auth: host.serverConfig.auth,
                  sessionMethod: "bearer-access-token",
                  scopes: answers.scopes,
                }
              : { ...host.descriptor, ...answers.descriptor },
          );
        }),
    );
  });
  return { box, answers, reads, serve };
}

const sessionsOf = (state: ClientStoryState) =>
  Context.get(state.runtimeContext(), EnvironmentSessions.EnvironmentSessions);

describe("Spec: connecting to a computer behind the gate", () => {
  it.effect("opens a known computer's socket beside its reads and reads its session once", () => {
    const { box, answers, reads, serve } = gateComputer("env-gate-known");
    answers.delay = "3 seconds";
    return Story.make({ name: "gate-known-computer", hosts: [box] })(
      serve,
      Connection.seedServerConfigCache(box),
      Connection.setGateComputers(box),
      Story.settle(2),
      Story.advance("100 millis"),
      Story.Client.expectConnected(box, { generation: 1 }),
      Story.do("a command waits for the read already on its way", (state) =>
        Effect.gen(function* () {
          const command = yield* Effect.forkChild(
            sessionsOf(state).authorize(box.environmentId, COMMAND),
          );
          yield* TestClock.adjust("1 second");
          expect(command.pollUnsafe()).toBeUndefined();
          yield* TestClock.adjust("2 seconds");
          yield* Fiber.join(command);
          // The descriptor's second copy is its own hedge against a stalled connection.
          expect(reads).toEqual({ descriptor: 2, session: 1 });
        }),
      ),
    );
  });

  it.effect("asks a computer it holds no config of before it opens a socket", () => {
    const { box, answers, serve } = gateComputer("env-gate-new");
    answers.delay = "1 second";
    return Story.make({ name: "gate-new-computer", hosts: [box] })(
      serve,
      Connection.setGateComputers(box),
      Story.advance("900 millis"),
      Connection.expectTransport(box, { socketCount: 0 }),
      Story.advance("200 millis"),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
    );
  });

  it.effect("replaces the saved descriptor with the one of the computer's live config", () => {
    const { box, serve } = gateComputer("env-gate-updated");
    return Story.make({ name: "gate-updated-computer", hosts: [box] })(
      serve,
      Connection.seedServerConfigCache(box),
      Connection.upgradeProtocol(box, { serverVersion: "99.0.0" }),
      Connection.setGateComputers(box),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      Story.do("the connection carries the new version", (state) =>
        Effect.gen(function* () {
          const prepared = yield* state.currentPrepared(box.environmentId);
          expect(prepared?.descriptor?.serverVersion).toBe("99.0.0");
        }),
      ),
    );
  });

  // The socket never opens in these, as the gate answers a refused one without a reason.
  const refusals = [
    {
      name: "refuses the gate's token",
      answers: { authenticated: false },
      failure: { tag: "ConnectionBlockedError", failureCause: "gate_token_refused" },
    },
    {
      name: "is another computer now",
      answers: { descriptor: { environmentId: EnvironmentId.make("env-other") } },
      failure: { tag: "ConnectionBlockedError", reason: "configuration" },
    },
  ] as const;
  for (const socket of ["refused", "stuck"] as const) {
    it.effect.each(refusals)(
      `says why when a computer known before $name, with its socket ${socket}`,
      ({ name, answers: changed, failure }) => {
        const { box, answers, serve } = gateComputer(`env-gate-${socket}`);
        Object.assign(answers, changed);
        answers.delay = "200 millis";
        return Story.make({ name: `gate-${socket}-${name}`, hosts: [box] })(
          serve,
          Connection.seedServerConfigCache(box),
          Connection.setEndpoint(
            box,
            socket === "refused" ? { failSocketOpen: true } : { socketOpenDelay: "1 hour" },
          ),
          Connection.setGateComputers(box),
          Story.advance("300 millis"),
          Connection.expectState(box, { phase: "blocked", failure }),
        );
      },
    );
  }

  it.effect("marks a computer known before that this app has become too old for", () => {
    const { box, answers, serve } = gateComputer("env-gate-protocol");
    answers.descriptor = { orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION + 1 };
    return Story.make({ name: "gate-protocol", hosts: [box] })(
      serve,
      Connection.seedServerConfigCache(box),
      Connection.setEndpoint(box, { failSocketOpen: true }),
      Connection.setGateComputers(box),
      Story.advance("300 millis"),
      Connection.expectEntry(box, { unsupported: true }),
    );
  });

  it.effect("checks the version in the live config when that comes before the reads", () => {
    const { box, answers, serve } = gateComputer("env-gate-protocol-live");
    answers.delay = "3 seconds";
    return Story.make({ name: "gate-protocol-live", hosts: [box] })(
      serve,
      Connection.seedServerConfigCache(box),
      Connection.upgradeProtocol(box, { protocolVersion: ORCHESTRATION_PROTOCOL_VERSION + 1 }),
      Connection.setGateComputers(box),
      Story.advance("300 millis"),
      Connection.expectEntry(box, { unsupported: true }),
    );
  });

  it.effect("keeps trying a computer that is off, and says it is unavailable", () => {
    const { box, answers, serve } = gateComputer("env-gate-off");
    answers.off = true;
    return Story.make({ name: "gate-computer-off", hosts: [box] })(
      serve,
      Connection.seedServerConfigCache(box),
      Connection.setEndpoint(box, { failSocketOpen: true }),
      Connection.setGateComputers(box),
      Story.advance("100 millis"),
      Connection.expectState(box, {
        phase: "backoff",
        failure: { tag: "ConnectionTransientError", reason: "remote-unavailable" },
      }),
      Story.do("the computer comes back", () => void (answers.off = false)),
      Connection.setEndpoint(box, { failSocketOpen: false }),
      Story.advance("5 seconds"),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
    );
  });

  it.effect(
    "replaces a socket that died in the background while old connections still stall",
    () => {
      const { box, answers, serve } = gateComputer("env-gate-resume");
      return Story.make({ name: "gate-dead-socket-on-return", hosts: [box] })(
        serve,
        Connection.seedServerConfigCache(box),
        Connection.setGateComputers(box),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),
        Story.advance("40 seconds"),

        Story.do("every HTTP request stalls", () => void (answers.delay = "1 hour")),
        Story.Host.setProbeBehavior(box, { mode: "silent" }),
        Story.Network.wakeup("application-active-long"),
        Story.settle(2),
        Story.advance("400 millis"),
        Connection.expectTransport(box, { socketCount: 1 }),
        Story.advance("100 millis"),
        Connection.expectTransport(box, { socketCount: 2 }),
        Story.Client.awaitConnected(box, { minGeneration: 2 }),
      );
    },
  );

  it.effect("lets a granted command go while an old grant is read again", () => {
    const { box, answers, reads, serve } = gateComputer("env-gate-grants");
    const authorize = (state: ClientStoryState) =>
      sessionsOf(state).authorize(box.environmentId, COMMAND);
    return Story.make({ name: "gate-stale-grants", hosts: [box] })(
      serve,
      Connection.seedServerConfigCache(box),
      Connection.setGateComputers(box),
      Story.Client.awaitConnected(box, { minGeneration: 1 }),
      Story.do("an open screen keeps the computer's session state", (state) =>
        sessionsOf(state)
          .transportSession(box.environmentId)
          .pipe(Stream.runDrain, Effect.forkScoped, Effect.asVoid),
      ),
      Story.do("the first command asks", (state) =>
        Effect.gen(function* () {
          const command = yield* Effect.forkChild(authorize(state));
          yield* TestClock.adjust("10 millis");
          yield* Fiber.join(command);
        }),
      ),

      Story.advance("31 seconds"),
      Story.do("the computer takes the right away", () => {
        answers.scopes = [AuthOrchestrationReadScope];
        answers.delay = "1 second";
      }),
      // Not held up: the computer itself refuses this one.
      Story.do("the next command goes at once", authorize),
      Story.settle(),
      Story.advance("1 second"),
      Story.do("the one after is refused here", (state) =>
        Effect.gen(function* () {
          expect(reads.session).toBe(2);
          expect(Exit.isFailure(yield* Effect.exit(authorize(state)))).toBe(true);
        }),
      ),

      Story.advance("31 seconds"),
      Story.do("an old refusal is asked again, not believed", (state) =>
        Effect.gen(function* () {
          answers.scopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
          const command = yield* Effect.forkChild(authorize(state));
          for (let turn = 0; turn < 6; turn += 1) yield* Effect.yieldNow;
          expect(command.pollUnsafe()).toBeUndefined();
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(command);
        }),
      ),
    );
  });
});
