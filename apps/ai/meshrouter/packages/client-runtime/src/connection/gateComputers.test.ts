import { OLD_SESSION_COOKIE } from "@meshrouter/contracts/legacyNames";
import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  describeGateComputer,
  gateBaseUrls,
  GATE_POLL_MS,
  gatePollPace,
  gateRegistration,
  makeGateRegistrations,
  nextKnownComputers,
  readGateSession,
} from "./gateComputers.ts";

const ORIGIN = "https://ai.example.com";

/** A gate with one computer, whose token works or not. */
const gate = (state: { tokenWorks: boolean }) =>
  HttpClient.make((request) =>
    Effect.sync(() => {
      const path = new URL(request.url).pathname;
      const body =
        path === "/gate/computers"
          ? {
              computers: [
                {
                  id: "pc",
                  label: "pc",
                  online: true,
                  ...(state.tokenWorks ? {} : { problem: "token" }),
                },
              ],
            }
          : path === "/env/pc/api/auth/session"
            ? {
                authenticated: state.tokenWorks,
                auth: {
                  policy: "remote-reachable",
                  bootstrapMethods: [],
                  sessionMethods: ["bearer-access-token"],
                  sessionCookieName: OLD_SESSION_COOKIE,
                },
              }
            : {
                environmentId: "env-pc",
                label: "Workshop",
                platform: { os: "linux", arch: "x64" },
                serverVersion: "1.0.0",
                capabilities: { repositoryIdentity: true },
              };
      return HttpClientResponse.fromWeb(request, Response.json(body));
    }),
  );

const pc = { id: "pc", label: "pc", environmentId: EnvironmentId.make("env-pc") };

describe("gate computers", () => {
  it("mounts each computer under its own path", () => {
    expect(gateBaseUrls("https://ai.example.com", "pc")).toEqual({
      httpBaseUrl: "https://ai.example.com/env/pc/",
      wsBaseUrl: "wss://ai.example.com/env/pc/",
    });
    expect(gateRegistration(pc, "https://ai.example.com").target.connectionId).toBe("gate:pc");
  });

  it("keeps an offline computer registered", () => {
    expect(nextKnownComputers([pc], [{ id: "pc", label: "pc", online: false }], new Map())).toEqual(
      [pc],
    );
  });

  it("registers a computer only once its environment is known", () => {
    const listed = [{ id: "mac", label: "mac", online: true }];
    expect(nextKnownComputers([], listed, new Map())).toEqual([]);
    expect(
      nextKnownComputers(
        [],
        listed,
        new Map([
          ["mac", { id: "mac", label: "Studio", environmentId: EnvironmentId.make("env-mac") }],
        ]),
      ),
    ).toEqual([{ id: "mac", label: "Studio", environmentId: "env-mac" }]);
  });

  it("drops a computer the gate no longer lists", () => {
    expect(nextKnownComputers([pc], [], new Map())).toEqual([]);
  });

  it.effect("says when the computer refuses the gate's token", () =>
    Effect.gen(function* () {
      const state = { tokenWorks: false };
      const { httpBaseUrl } = gateBaseUrls(ORIGIN, "pc");
      const describeIt = describeGateComputer({
        label: "Workshop",
        httpBaseUrl,
        session: readGateSession({ httpBaseUrl }).pipe(
          Effect.provideService(HttpClient.HttpClient, gate(state)),
        ),
      }).pipe(Effect.provideService(HttpClient.HttpClient, gate(state)));
      expect(yield* Effect.flip(describeIt)).toMatchObject({
        _tag: "ConnectionBlockedError",
        failureCause: "gate_token_refused",
        detail: expect.stringContaining("Wrong or expired gate key for Workshop."),
      });
      state.tokenWorks = true;
      expect(yield* describeIt).toMatchObject({ environmentId: "env-pc" });
    }),
  );

  it("lets the timer rest for a minute only after an answer with everything on", () => {
    const pace = gatePollPace();
    expect(pace.due(0)).toBe(true);
    pace.answered(true, 0);
    const due = [1, 2, 3, 4].map((step) => pace.due(step * GATE_POLL_MS));
    expect(due).toEqual([false, false, false, true]);
    expect([pace.fresh(1), pace.fresh(GATE_POLL_MS)]).toEqual([true, false]);
    pace.answered(false, GATE_POLL_MS);
    expect(pace.due(GATE_POLL_MS)).toBe(true);
    expect(pace.fresh(GATE_POLL_MS)).toBe(false);
  });

  it.effect("names a computer that is off and was never seen", () =>
    Effect.gen(function* () {
      const unseen: Array<ReadonlyArray<string>> = [];
      const offlineNames: Array<ReadonlyArray<string>> = [];
      const listed = HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
              computers: [
                { id: "pc", label: "Workshop", online: false },
                { id: "mac", label: "Studio", online: false },
              ],
            }),
          ),
        ),
      );
      yield* makeGateRegistrations({
        origin: ORIGIN,
        ticks: Stream.make(1),
        read: () => JSON.stringify([pc]),
        write: () => {},
        onPolled: (_offline, _known, names, offlineNamesSeen) => {
          unseen.push(names);
          offlineNames.push(offlineNamesSeen);
        },
        onCameOnline: () => {},
      }).pipe(Stream.runDrain, Effect.provideService(HttpClient.HttpClient, listed));
      expect(unseen).toEqual([["Studio"]]);
      expect(offlineNames).toEqual([["pc", "Studio"]]);
    }),
  );

  it.effect("keeps the computer's own name, and reconnects once its token works again", () =>
    Effect.gen(function* () {
      const state = { tokenWorks: false };
      const written: string[] = [];
      const online: number[] = [];
      const settled: boolean[] = [];
      let polls = 0;
      yield* makeGateRegistrations({
        origin: ORIGIN,
        ticks: Stream.fromIterable([1, 2, 3]).pipe(
          Stream.tap((tick) => Effect.sync(() => void (state.tokenWorks = tick > 1))),
        ),
        read: () => null,
        write: (known) => written.push(known),
        onPolled: (_offline, _known, _unseen, _names, _listed, all) => {
          polls += 1;
          settled.push(all);
        },
        onCameOnline: () => online.push(polls),
      }).pipe(Stream.runDrain, Effect.provideService(HttpClient.HttpClient, gate(state)));
      expect(polls).toBe(3);
      expect(online).toEqual([1]);
      // The refused key keeps the timer at its short step until it works.
      expect(settled).toEqual([false, true, true]);
      expect(written.at(-1)).toBe('[{"id":"pc","label":"Workshop","environmentId":"env-pc"}]');
    }),
  );

  /** A gate listing these computers; `answer` says when and as what each describes itself. */
  const listing = (ids: ReadonlyArray<string>, answer: (id: string) => Effect.Effect<string>) =>
    HttpClient.make((request) => {
      const path = new URL(request.url).pathname;
      const reply = (body: unknown) => HttpClientResponse.fromWeb(request, Response.json(body));
      if (path === "/gate/computers") {
        return Effect.succeed(
          reply({ computers: ids.map((id) => ({ id, label: id, online: true })) }),
        );
      }
      const id = path.split("/")[2]!;
      return Effect.map(answer(id), (environmentId) =>
        reply({
          environmentId,
          label: id,
          platform: { os: "linux", arch: "x64" },
          serverVersion: "1.0.0",
          capabilities: { repositoryIdentity: true },
        }),
      );
    });

  const connectionIds = (
    emissions: ReadonlyArray<ReadonlyArray<ReturnType<typeof gateRegistration>>>,
  ) => emissions.map((entries) => entries.map((entry) => entry.target.connectionId));

  it.effect("registers a computer that answers while another stays silent", () =>
    Effect.gen(function* () {
      const emitted = yield* makeGateRegistrations({
        origin: ORIGIN,
        ticks: Stream.make(1),
        read: () => null,
        write: () => {},
        onPolled: () => {},
        onCameOnline: () => {},
      }).pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.provideService(
          HttpClient.HttpClient,
          listing(["mac", "pc"], (id) => (id === "mac" ? Effect.never : Effect.succeed("env-pc"))),
        ),
      );
      expect(connectionIds(emitted)).toEqual([[], ["gate:pc"]]);
    }),
  );

  it.effect("never drops an environment while its new id is still being read", () =>
    Effect.gen(function* () {
      // The other computer answers first.
      const macAnswered = yield* Deferred.make<void>();
      const emitted = yield* makeGateRegistrations({
        origin: ORIGIN,
        ticks: Stream.make(1),
        read: () => JSON.stringify([pc]),
        write: () => {},
        onPolled: () => {},
        onCameOnline: () => {},
      }).pipe(
        Stream.runCollect,
        Effect.provideService(
          HttpClient.HttpClient,
          listing(["pc-new", "mac"], (id) =>
            id === "mac"
              ? Effect.as(Deferred.succeed(macAnswered, undefined), "env-mac")
              : Effect.as(Deferred.await(macAnswered), "env-pc"),
          ),
        ),
      );
      expect(connectionIds(emitted)).toEqual([["gate:pc"], ["gate:pc-new", "gate:mac"]]);
    }),
  );
});
