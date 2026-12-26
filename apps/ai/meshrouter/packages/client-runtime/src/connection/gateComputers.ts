import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { fetchRemoteEnvironmentDescriptor } from "../environment/index.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
} from "./catalog.ts";
import { BearerConnectionTarget, GATE_CONNECTION_ID_PREFIX } from "./model.ts";

const GateComputer = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  online: Schema.Boolean,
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

/**
 * The computers to register: every listed one whose environment is known, online or not.
 * A computer leaves only when the gate stops listing it.
 */
export function nextKnownComputers(
  previous: ReadonlyArray<KnownComputer>,
  listed: ReadonlyArray<GateComputer>,
  described: ReadonlyMap<string, EnvironmentId>,
): ReadonlyArray<KnownComputer> {
  const seen = new Set<EnvironmentId>();
  return listed.flatMap(({ id, label }) => {
    const environmentId =
      described.get(id) ?? previous.find((computer) => computer.id === id)?.environmentId;
    if (environmentId === undefined || seen.has(environmentId)) return [];
    seen.add(environmentId);
    return [{ id, label, environmentId }];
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
  /** After each answered poll: ids of the computers that are off, and how many are registered. */
  readonly onPolled: (offline: ReadonlyArray<string>, known: number) => void;
  readonly onCameOnline: () => void;
}

/** Each emission is the full set of computers the connection registry should hold. */
export const makeGateRegistrations = (input: GateComputersInput) =>
  Stream.suspend(() => {
    const { origin } = input;
    let known: ReadonlyArray<KnownComputer> = [];
    try {
      known = Option.getOrElse(decodeKnown(input.read()), (): ReadonlyArray<KnownComputer> => []);
    } catch {
      // Unreadable storage: the next poll fills the list.
    }
    // Online computers whose environment id was read since they last came online.
    const described = new Map<string, EnvironmentId>();
    const offline = new Set<string>();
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
        Effect.map((descriptor) => [computer.id, descriptor.environmentId] as const),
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
      if (Option.isNone(list)) return registrations();
      const { computers } = list.value;
      const off = computers.flatMap(({ id, online }) => (online ? [] : [id]));
      for (const id of off) {
        offline.add(id);
        described.delete(id);
      }
      const answers = yield* Effect.forEach(
        computers.filter((computer) => computer.online && !described.has(computer.id)),
        describe,
        { concurrency: "unbounded" },
      );
      for (const answer of answers) {
        if (Option.isNone(answer)) continue;
        const [id, environmentId] = answer.value;
        described.set(id, environmentId);
        if (offline.delete(id)) input.onCameOnline();
      }
      known = nextKnownComputers(known, computers, described);
      input.write(encodeKnown(known));
      input.onPolled(off, known.length);
      return registrations();
    });

    return Stream.concat(
      Stream.succeed(registrations()),
      input.ticks.pipe(Stream.mapEffect(() => poll)),
    );
  });
