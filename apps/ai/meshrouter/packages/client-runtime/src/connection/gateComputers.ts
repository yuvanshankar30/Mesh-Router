import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { fetchRemoteSessionState } from "../authorization/remote.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/index.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
} from "./catalog.ts";
import { gateTokenRefusedError, mapRemoteEnvironmentError } from "./errors.ts";
import { BearerConnectionTarget, GATE_CONNECTION_ID_PREFIX, type SessionRead } from "./model.ts";

const GateComputer = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  online: Schema.Boolean,
  /** "token": the computer answers but refuses the gate's own credential. */
  problem: Schema.optionalKey(Schema.String),
});
export type GateComputer = typeof GateComputer.Type;
const ComputerList = Schema.Struct({ computers: Schema.Array(GateComputer) });

// Remembered so an offline computer stays registered: dropping it deletes its threads and drafts.
const KnownComputer = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  environmentId: EnvironmentId,
});
export type KnownComputer = typeof KnownComputer.Type;
export const KnownComputers = Schema.fromJsonString(Schema.Array(KnownComputer));

const decodeComputerList = Schema.decodeUnknownOption(ComputerList);

/** How often the apps' timer asks the gate for the computer list. */
export const GATE_POLL_MS = 15_000;
// Under a minute, so that the timer's fourth step after an answer asks again.
const SETTLED_MS = 55_000;

/**
 * Lets the timer rest while the last answer had every computer on and connected: each of those
 * calls counts against the free plan's day. A return to the app may skip an answer that is still
 * fresh; anything else that asks, such as a closed socket, does so at once.
 */
export function gatePollPace() {
  let restUntil = 0;
  let freshUntil = 0;
  return {
    due: (now: number) => now >= restUntil,
    fresh: (now: number) => now < freshUntil,
    answered: (settled: boolean, now: number) => {
      restUntil = settled ? now + SETTLED_MS : 0;
      freshUntil = settled ? now + GATE_POLL_MS : 0;
    },
  };
}

export function gateBaseUrls(origin: string, id: string) {
  const httpBaseUrl = `${origin}/env/${encodeURIComponent(id)}/`;
  return { httpBaseUrl, wsBaseUrl: httpBaseUrl.replace(/^http/, "ws") };
}

export function gateRegistration(computer: KnownComputer, origin: string) {
  const { id, environmentId, label } = computer;
  const connectionId = `${GATE_CONNECTION_ID_PREFIX}${id}`;
  return new BearerConnectionRegistration({
    target: new BearerConnectionTarget({ environmentId, label, connectionId }),
    profile: new BearerConnectionProfile({
      connectionId,
      environmentId,
      label,
      ...gateBaseUrls(origin, id),
    }),
    // Required by the registration and never sent: see GATE_CONNECTION_ID_PREFIX.
    credential: new BearerConnectionCredential({ token: "gate" }),
  });
}

/** What the computer says about the gate's session with it; null without an answer. */
export const readGateSession = Effect.fn("clientRuntime.connection.readGateSession")(
  function* (input: { readonly httpBaseUrl: string }) {
    const state = yield* Effect.option(fetchRemoteSessionState(input));
    if (Option.isNone(state)) return null;
    return { state: state.value, at: yield* Clock.currentTimeMillis } satisfies SessionRead;
  },
);

/**
 * Reads a computer's descriptor. That is public, so it also takes the computer's answer about the
 * gate's credential: a refused WebSocket tells a browser nothing.
 */
export const describeGateComputer = Effect.fn("clientRuntime.connection.describeGateComputer")(
  function* (input: {
    readonly label: string;
    readonly httpBaseUrl: string;
    readonly session: Effect.Effect<SessionRead | null>;
  }) {
    const [descriptor, session] = yield* Effect.all(
      [
        fetchRemoteEnvironmentDescriptor({ httpBaseUrl: input.httpBaseUrl }).pipe(
          Effect.mapError((error) => mapRemoteEnvironmentError(error)),
        ),
        input.session,
      ],
      { concurrency: "unbounded" },
    );
    if (session?.state.authenticated === false) {
      return yield* gateTokenRefusedError(input.label);
    }
    return descriptor;
  },
);

/**
 * The computers to register: every listed one whose environment is known, online or not.
 * A computer leaves only when the gate stops listing it.
 */
export function nextKnownComputers(
  previous: ReadonlyArray<KnownComputer>,
  listed: ReadonlyArray<GateComputer>,
  described: ReadonlyMap<string, KnownComputer>,
): ReadonlyArray<KnownComputer> {
  const seen = new Set<EnvironmentId>();
  return listed.flatMap(({ id }) => {
    const computer = described.get(id) ?? previous.find((known) => known.id === id);
    if (computer === undefined || seen.has(computer.environmentId)) return [];
    seen.add(computer.environmentId);
    return [computer];
  });
}

const decodeKnown = Schema.decodeUnknownOption(KnownComputers);
const encodeKnown = Schema.encodeSync(KnownComputers);

export interface GateComputersInput {
  readonly origin: string;
  /** Emits when the list may have changed. */
  readonly ticks: Stream.Stream<unknown>;
  /** Where the known computers are kept between launches. Only `read` may throw. */
  readonly read: () => string | null;
  readonly write: (known: string) => void;
  /**
   * After each answered poll: ids of the computers that are off, how many are registered, and
   * the names of those off that cannot be registered because their environment is not known yet.
   * `settled` means that all listed ones are on, accept the gate and have told who they are.
   */
  readonly onPolled: (
    offline: ReadonlyArray<string>,
    known: number,
    unseen: ReadonlyArray<string>,
    offlineNames: ReadonlyArray<string>,
    listed: ReadonlyArray<string>,
    settled: boolean,
  ) => void;
  readonly onCameOnline: () => void;
}

/**
 * Each emission is the full set of computers the connection registry should hold. A poll that
 * finds new computers may emit more than once, as each one answers.
 */
export const makeGateRegistrations = (input: GateComputersInput) =>
  Stream.suspend(() => {
    const { origin } = input;
    let known: ReadonlyArray<KnownComputer> = [];
    try {
      known = Option.getOrElse(decodeKnown(input.read()), (): ReadonlyArray<KnownComputer> => []);
    } catch {
      // Unreadable storage: the next poll fills the list.
    }
    // Online computers whose descriptor was read since they last came online.
    const described = new Map<string, KnownComputer>();
    const offline = new Set<string>();
    const refusing = new Set<string>();
    const registrations = () => known.map((computer) => gateRegistration(computer, origin));

    const listComputers = Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const response = yield* client.get(`${origin}/gate/computers`);
      if (response.status !== 200) return Option.none();
      return decodeComputerList(yield* response.json);
    }).pipe(Effect.orElseSucceed(() => Option.none()));

    const describe = (computer: GateComputer) =>
      fetchRemoteEnvironmentDescriptor({
        httpBaseUrl: gateBaseUrls(origin, computer.id).httpBaseUrl,
      }).pipe(
        Effect.map(({ environmentId, label }) => ({ id: computer.id, label, environmentId })),
        Effect.tapError((error) =>
          Effect.logWarning("Could not reach a computer through the gate.", {
            id: computer.id,
            error,
          }),
        ),
        Effect.option,
      );

    const poll = Effect.gen(function* () {
      const list = yield* listComputers;
      // A list that could not be read changes nothing.
      if (Option.isNone(list)) return Stream.succeed(registrations());
      const { computers } = list.value;
      const off = computers.flatMap(({ id, online }) => (online ? [] : [id]));
      for (const id of off) {
        offline.add(id);
        described.delete(id);
      }

      for (const { id, online, problem } of computers) {
        if (!online) continue;
        if (problem === "token") refusing.add(id);
        else if (refusing.delete(id)) input.onCameOnline();
      }

      // Each answer counts as it arrives, so a slow computer holds up no other.
      const unread = computers.filter((computer) => computer.online && !described.has(computer.id));
      let waiting = unread.length;
      const take = (answer: Option.Option<KnownComputer>) => {
        waiting -= 1;
        if (Option.isNone(answer)) return [];
        const { id } = answer.value;
        described.set(id, answer.value);
        if (offline.delete(id)) input.onCameOnline();
        const next = nextKnownComputers(known, computers, described);
        // Early only to add: dropping a computer deletes its threads, and one still being
        // read may turn out to be the same environment under a new id.
        const onlyAdds =
          next.length > known.length &&
          known.every((was) => next.some((is) => is.environmentId === was.environmentId));
        // The last answer's list is the one `finish` emits.
        if (!onlyAdds || waiting === 0) return [];
        known = next;
        return [registrations()];
      };

      const finish = Effect.sync(() => {
        known = nextKnownComputers(known, computers, described);
        input.write(encodeKnown(known));
        const unseen = computers.flatMap(({ id, label, online }) =>
          online || known.some((computer) => computer.id === id) ? [] : [label],
        );
        // A computer's own name, as the app shows it while it is on, over the gate's short one.
        const offlineNames = computers.flatMap(({ id, label, online }) =>
          online ? [] : [known.find((computer) => computer.id === id)?.label ?? label],
        );
        input.onPolled(
          off,
          known.length,
          unseen,
          offlineNames,
          computers.map(({ id }) => id),
          computers.every(
            ({ id, online, problem }) => online && problem === undefined && described.has(id),
          ),
        );
        return registrations();
      });

      return Stream.fromIterable(unread).pipe(
        Stream.mapEffect(describe, { concurrency: "unbounded", unordered: true }),
        Stream.flatMap((answer) => Stream.fromIterable(take(answer))),
        Stream.concat(Stream.fromEffect(finish)),
      );
    });

    return Stream.concat(
      Stream.succeed(registrations()),
      input.ticks.pipe(Stream.flatMap(() => Stream.unwrap(poll))),
    );
  });
