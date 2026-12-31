#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/global-timers, effecttsgo/crypto-random-uuid -- A script around a real server and raw sockets.
// Speed check: how long the iPhone app takes to reach a computer through a local gate, until the
// chat list shows and until a new chat is accepted, with a calm and with a busy computer. It runs
// the app's own client runtime with the phone's options in Node, against a made-up server. It draws
// no screen and reads no phone storage, so Keychain, SQLite and TLS time are not in it.
// Prints a table and exits 1 when a median is over its limit (report.ts).
//   node scripts/metrics/gate/connect-metrics.ts [--rounds 5] [--trace] [--out result.json]
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { MessageId, ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ConnectionLayer from "../../../packages/client-runtime/src/connection/layer.ts";
import { makeGateRegistrations } from "../../../packages/client-runtime/src/connection/gateComputers.ts";
import * as EnvironmentRegistry from "../../../packages/client-runtime/src/connection/registry.ts";
import * as PlatformConnectionSource from "../../../packages/client-runtime/src/platform/source.ts";
import * as RpcHttp from "../../../packages/client-runtime/src/rpc/http.ts";
import * as BoundedThreadSnapshotHttp from "../../../packages/client-runtime/src/state/boundedThreadSnapshotHttp.ts";
import * as ClientState from "../../../packages/client-runtime/src/state/clientState.ts";
import * as EnvironmentServers from "../../../packages/client-runtime/src/state/environmentServers.ts";
import * as PullRequestDiffLoader from "../../../packages/client-runtime/src/state/pullRequestDiffHttp.ts";
import { createEnvironmentSessionAtoms } from "../../../packages/client-runtime/src/state/session.ts";
import { createEnvironmentShellAtoms } from "../../../packages/client-runtime/src/state/shell.ts";
import * as ShellSnapshotLoader from "../../../packages/client-runtime/src/state/shellSnapshotHttp.ts";
import { createThreadEnvironmentAtoms } from "../../../packages/client-runtime/src/state/threadCommands.ts";
import * as ThreadHistoryController from "../../../packages/client-runtime/src/state/threadHistoryController.ts";
import { resolveThreadOutboxDeliveryAction } from "../../../packages/client-runtime/src/state/threadOutbox.ts";
import {
  makeFakePlatform,
  makeInMemoryStorage,
  type InMemoryStorage,
} from "../../../packages/client-runtime/testkit/FakePlatform.ts";
import {
  makeFakeDpopSigner,
  makeFakeRelay,
  TEST_RELAY_URL,
} from "../../../packages/client-runtime/testkit/FakeRelay.ts";
import { cleanups, createComputer, say, stop } from "./computer.ts";
import { PROVIDER_INSTANCE, projectIdOf } from "./fixture.ts";
import { delayedLink, signIn, startGate } from "./local-gate.ts";
import { CONNECT_LIMITS, overLimit, table } from "./report.ts";

// The runtime words its messages through the app's translations.
await import("../../../packages/shared/src/testing/i18n.ts");

const { values: flags } = NodeUtil.parseArgs({
  options: {
    rounds: { type: "string", default: "5" },
    /** Prints every request of each kind of run, from the last round. */
    trace: { type: "boolean", default: false },
    out: { type: "string" },
  },
});
const rounds = Number(flags.rounds);
// The limits hold for this workload only.
const CHATS = 200;
const COMPUTER_DELAY_MS = 60;
const PHONE_DELAY_MS = 20;
/** The busy computer: its server's one thread is held this long, then free this long, over and over. */
const HELD_MS = 1500;
const FREE_MS = 200;

const computer = createComputer("meshrouter-connect-speed-");
const busyFile = NodePath.join(computer.home, "busy");
/** Holds the server's thread while the file `busy` exists, as a slow synchronous job would. */
const holder = NodePath.join(computer.home, "hold.mjs");
NodeFS.writeFileSync(
  holder,
  `import { existsSync } from "node:fs";
if (process.argv.includes("serve")) {
  const lock = new Int32Array(new SharedArrayBuffer(4));
  const turn = () => {
    const busy = existsSync(${JSON.stringify(busyFile)});
    if (busy) Atomics.wait(lock, 0, 0, ${HELD_MS});
    setTimeout(turn, busy ? ${FREE_MS} : 100).unref();
  };
  turn();
}
`,
);
computer.env.NODE_OPTIONS = `--import=${holder}`;
const setBusy = (on: boolean) => {
  if (on) NodeFS.writeFileSync(busyFile, "");
  else NodeFS.rmSync(busyFile, { force: true });
};
/**
 * Makes the computer busy and waits `ms`, so that the measured part starts at a known point of the
 * held time. The rounds spread these points evenly, or a median would turn on a few milliseconds.
 */
async function becomeBusy(ms: number | undefined) {
  if (ms === undefined) return;
  setBusy(true);
  await NodeTimersPromises.setTimeout(ms);
}

interface Step {
  readonly at: number;
  readonly what: string;
}
interface Phone {
  readonly origin: string;
  /** Sockets get a link of their own: Node would open one over a kept HTTP connection. */
  readonly socketOrigin: string;
  readonly cookie: string;
  readonly storage: InMemoryStorage;
  known: string | null;
}

/** The phone's two ways to the gate, marking what goes over them. */
function openWire(phone: Phone) {
  const started = performance.now();
  const steps: Step[] = [];
  const mark = (what: string) => {
    const at = performance.now() - started;
    steps.push({ at, what });
    return at;
  };

  const read: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== phone.origin) throw new TypeError("no internet here");
    mark(`> ${request.method} ${url.pathname}`);
    const headers = new Headers(request.headers);
    headers.set("cookie", `mr_session=${phone.cookie}`);
    headers.set("origin", phone.origin);
    try {
      const response = await fetch(new Request(request, { headers }));
      const body = await response.arrayBuffer();
      mark(`< ${response.status} ${url.pathname}`);
      return new Response(response.status === 204 ? null : body, response);
    } catch (error) {
      mark(`x ${url.pathname}`);
      throw error;
    }
  };

  const openSocket: Socket.WebSocketConstructor["Service"] = (address) => {
    const url = address.replace(
      phone.origin.replace("http", "ws"),
      phone.socketOrigin.replace("http", "ws"),
    );
    mark("> socket");
    const socket = new WebSocket(url, {
      headers: { cookie: `mr_session=${phone.cookie}`, origin: phone.socketOrigin },
    } as unknown as string[]);
    socket.addEventListener("open", () => mark("< socket open"));
    socket.addEventListener("close", (event) => mark(`socket closed ${event.code}`));
    return socket;
  };

  return { steps, mark, read, openSocket };
}

/** One launch of the app's connection code. */
async function launchApp(phone: Phone) {
  const wire = openWire(phone);
  const outer = await Effect.runPromise(
    Effect.gen(function* () {
      const platform = yield* makeFakePlatform({
        storage: phone.storage,
        clientMetadata: { surface: "mobile", deviceType: "mobile", label: "iPhone", os: "ios" },
      });
      const relay = yield* makeFakeRelay(TEST_RELAY_URL);
      const ticks = yield* Queue.unbounded<void>();
      return { platform, relay, ticks };
    }).pipe(Effect.scoped),
  );
  const http = RpcHttp.layerRemoteHttpClient(wire.read);
  const registrations = Layer.succeed(PlatformConnectionSource.PlatformConnectionSource, {
    registrations: makeGateRegistrations({
      origin: phone.origin,
      ticks: Stream.fromQueue(outer.ticks),
      read: () => phone.known,
      write: (known) => {
        phone.known = known;
      },
      onPolled: () => undefined,
      onCameOnline: () => undefined,
    }).pipe(Stream.provide(http)),
  });
  const base = Layer.mergeAll(
    outer.platform.makeLayer(),
    http,
    Layer.succeed(Socket.WebSocketConstructor, wire.openSocket),
    makeFakeDpopSigner().layer,
    outer.relay.layerClient.pipe(Layer.provide(Layer.merge(http, makeFakeDpopSigner().layer))),
    Logger.layer([]),
  ).pipe((all) => Layer.merge(all, registrations));
  // The options of apps/mobile/src/connection/runtime.ts on an iPhone.
  const connection = ConnectionLayer.layerWithOptions({
    routeOrder: "responsive",
    omitKeybindings: true,
    sparseSettings: true,
    usageLimitSources: true,
    hostPressure: true,
    usageLimitsCommand: true,
    providerCatalogsOnDemand: true,
    providerCatalogDigests: true,
    providerStatusDeltas: true,
    modelCapabilityProfiles: true,
    pingInterval: "10 seconds",
  });
  const layer = ClientState.layer().pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        PullRequestDiffLoader.layer,
        BoundedThreadSnapshotHttp.layer,
        ShellSnapshotLoader.layer,
        ThreadHistoryController.layer,
        SecureRandom.layerWebCrypto,
      ).pipe(Layer.provideMerge(connection.pipe(Layer.provideMerge(base)))),
    ),
  );
  const atoms = AtomRegistry.make();
  const runtime = Atom.runtime(layer);
  const session = createEnvironmentSessionAtoms(runtime);
  const shell = createEnvironmentShellAtoms(runtime);
  const threads = createThreadEnvironmentAtoms(
    runtime,
    () => Atom.make(null),
    () => Atom.make([]) as never,
  );
  /** The first computer the app knows, and its connection's phase. */
  const environmentAtom = runtime.atom(
    Stream.unwrap(
      Effect.map(EnvironmentRegistry.EnvironmentRegistry, (registry) =>
        Stream.unwrap(
          Effect.map(firstEnvironment(registry), (environmentId) =>
            registry
              .stateChanges(environmentId)
              .pipe(Stream.map((state) => ({ environmentId, phase: state.phase }))),
          ),
        ),
      ),
    ),
  );

  // Runs `done` each time the read value changes, until it answers.
  const when = <A, B>(atom: Atom.Atom<A>, done: (value: A) => B | undefined) =>
    new Promise<B>((resolve, reject) => {
      const timer = setTimeout(() => {
        stopWatching();
        reject(new Error(`Gave up after 60 s: ${JSON.stringify(wire.steps.slice(-12))}`));
      }, 60_000);
      let stopWatching = () => {};
      let over = false;
      stopWatching = atoms.subscribe(
        atom,
        (value) => {
          if (over) return;
          const answer = done(value);
          if (answer === undefined) return;
          over = true;
          clearTimeout(timer);
          resolve(answer);
          setTimeout(() => stopWatching());
        },
        { immediate: true },
      );
    });

  // The screens read the config as soon as the app knows its computers, which also saves it.
  const configAtom = Atom.family((environmentId: EnvironmentId) =>
    runtime.atom(
      Stream.unwrap(
        Effect.map(EnvironmentServers.EnvironmentServers, (servers) =>
          servers.config(environmentId),
        ),
      ),
    ),
  );

  const environmentId = when(environmentAtom, (result) =>
    AsyncResult.isSuccess(result) ? result.value.environmentId : undefined,
  ).then((id) => {
    atoms.mount(configAtom(id));
    atoms.mount(shell.stateValueAtom(id));
    atoms.mount(session.sessionStateAtom(id));
    return id;
  });
  /** When the chat list is on screen, from the phone's storage or from the computer. */
  const listShown = environmentId.then(async (id) => {
    await when(shell.stateValueAtom(id), ({ snapshot }) =>
      Option.isSome(snapshot) ? true : undefined,
    );
    return wire.mark("LIST SHOWN");
  });
  listShown.catch(() => undefined);

  // As App.tsx and gate/session.ts do: the session check runs beside the connection, and the
  // first list of computers waits for its answer.
  const checked = wire.read(`${phone.origin}/gate/session`).then(async (response) => {
    await response.text();
    if (response.status !== 200) throw new Error(`/gate/session answered ${response.status}`);
    Queue.offerUnsafe(outer.ticks, undefined);
  });
  checked.catch(() => undefined);

  /**
   * Writes a new chat and sends it as soon as the outbox would: connected, allowed to by the
   * computer's answer about this phone, and the shared delivery rule saying so.
   */
  async function sendNewChat(id: EnvironmentId) {
    let connected = false;
    await Promise.all([
      when(environmentAtom, (result) =>
        AsyncResult.isSuccess(result) && result.value.phase === "connected" ? true : undefined,
      ).then(() => {
        connected = true;
      }),
      when(session.sessionStateAtom(id), (result) =>
        AsyncResult.isSuccess(result) ? true : undefined,
      ),
    ]);
    await when(shell.stateValueAtom(id), ({ status }) =>
      resolveThreadOutboxDeliveryAction({
        isCreation: true,
        neverSent: true,
        threadExists: false,
        shellStatus: status,
        environmentConnected: connected,
      }) === "send"
        ? true
        : undefined,
    );
    const threadId = ThreadId.make(crypto.randomUUID());
    const settings = {
      modelSelection: {
        instanceId: ProviderInstanceId.make(PROVIDER_INSTANCE),
        model: "bench-stream",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
    } as const;
    await Effect.runPromise(
      threads.startTurn.run(atoms, {
        environmentId: id,
        input: {
          threadId,
          message: {
            messageId: MessageId.make(crypto.randomUUID()),
            role: "user",
            text: "Say hello.",
            attachments: [],
          },
          titleSeed: "Speed check",
          creationSource: "mobile",
          ...settings,
          bootstrap: {
            createThread: {
              projectId: ProjectId.make(projectIdOf(0)),
              title: "Speed check",
              ...settings,
              branch: null,
              worktreePath: null,
              createdAt: new Date().toISOString(),
            },
          },
        } as never,
      }),
    );
    return { threadId, at: wire.mark("ACCEPTED") };
  }

  return {
    ...wire,
    platform: outer.platform,
    environmentId,
    listShown,
    checked,
    sendNewChat,
    deleteChat: (id: EnvironmentId, threadId: ThreadId) =>
      Effect.runPromise(
        threads.delete.run(atoms, { environmentId: id, input: { threadId } } as never),
      ).catch(() => undefined),
    close: () => atoms.dispose(),
  };
}

const firstEnvironment = Effect.fn("firstEnvironment")(function* (
  registry: EnvironmentRegistry.EnvironmentRegistry["Service"],
) {
  for (;;) {
    const [first] = [...(yield* SubscriptionRef.get(registry.entries)).keys()];
    if (first !== undefined) return first;
    yield* Effect.sleep("2 millis");
  }
});

interface Run {
  /** From the start, or from the app coming back. */
  readonly list?: number;
  readonly accepted: number;
  readonly steps: ReadonlyArray<Step>;
}

/** The app starts, and a new chat is sent at once. */
async function coldStart(phone: Phone, busyFor?: number): Promise<Run> {
  await becomeBusy(busyFor);
  const app = await launchApp(phone);
  try {
    const id = await app.environmentId;
    const sent = await app.sendNewChat(id);
    const list = await app.listShown;
    await app.checked;
    const steps = [...app.steps];
    setBusy(false);
    await app.deleteChat(id, sent.threadId);
    return { list, accepted: sent.at, steps };
  } finally {
    app.close();
  }
}

/** The app is open, goes away, comes back and sends a new chat at once. */
async function comeBack(
  phone: Phone,
  busyFor: number | undefined,
  links: ReadonlyArray<Awaited<ReturnType<typeof delayedLink>>>,
  socket: "closed" | "silent",
): Promise<Run> {
  setBusy(false);
  const app = await launchApp(phone);
  try {
    const id = await app.environmentId;
    const first = await app.sendNewChat(id);
    await app.deleteChat(id, first.threadId);
    await NodeTimersPromises.setTimeout(300);
    await becomeBusy(busyFor);
    for (const link of links) {
      if (socket === "silent") link.silence();
      else link.drop();
    }
    const from = app.mark("BACK");
    const seen = app.steps.length;
    await Effect.runPromise(app.platform.emitWakeup("application-active-long"));
    const sent = await app.sendNewChat(id);
    const steps = app.steps.slice(seen).map((step) => ({ ...step, at: step.at - from }));
    setBusy(false);
    await app.deleteChat(id, sent.threadId);
    return { accepted: sent.at - from, steps };
  } finally {
    app.close();
  }
}

async function main() {
  say("writing made-up chats...");
  say((await computer.seed(CHATS, 6, 20)).stdout.trim());
  computer.writeSettings();
  say("starting the server and the gate...");
  const server = await computer.startServer();
  // A held server cannot end by itself.
  cleanups.push(() => setBusy(false));
  const issued = await computer.meshrouter(
    "auth",
    "session",
    "issue",
    "--ttl",
    "2h",
    "--token-only",
  );
  const tunnel = await delayedLink(server.port, COMPUTER_DELAY_MS);
  const assets = NodePath.join(computer.home, "assets");
  NodeFS.mkdirSync(assets);
  const gatePort = await startGate(tunnel.port, issued.stdout.trim(), assets);
  const links = [
    await delayedLink(gatePort, PHONE_DELAY_MS),
    await delayedLink(gatePort, PHONE_DELAY_MS),
  ] as const;
  const origin = `http://127.0.0.1:${links[0].port}`;
  const saved: Phone = {
    origin,
    socketOrigin: `http://127.0.0.1:${links[1].port}`,
    cookie: await signIn(origin),
    storage: makeInMemoryStorage(),
    known: null,
  };
  // Fills the phone's storage, and warms the server and the gate.
  await coldStart(saved);

  const kinds: Record<string, (busyFor: number | undefined) => Promise<Run>> = {
    first: (busyFor) =>
      coldStart({ ...saved, storage: makeInMemoryStorage(), known: null }, busyFor),
    saved: (busyFor) => coldStart(saved, busyFor),
    closed: (busyFor) => comeBack(saved, busyFor, links, "closed"),
    silent: (busyFor) => comeBack(saved, busyFor, links, "silent"),
  };
  const readings: Array<Record<string, number>> = [];
  const traces = new Map<string, ReadonlyArray<Step>>();
  for (let round = 1; round <= rounds; round++) {
    const reading: Record<string, number> = {};
    for (const busy of [false, true]) {
      say(`${busy ? "busy" : "calm"}, round ${round} of ${rounds}`);
      for (const [kind, run] of Object.entries(kinds)) {
        // No connection of the last run is used again, and its work ends.
        setBusy(false);
        for (const link of links) link.drop();
        await NodeTimersPromises.setTimeout(1_000);
        const name = `${busy ? "busy" : "calm"}.${kind}`;
        const busyFor = ((round - 0.5) * (HELD_MS + FREE_MS)) / rounds;
        const done = await run(busy ? busyFor : undefined);
        if (done.list !== undefined) reading[`${name}.list`] = Math.round(done.list);
        reading[`${name}.accepted`] = Math.round(done.accepted);
        traces.set(name, done.steps);
      }
    }
    readings.push(reading);
  }

  const result = {
    size: {
      chats: CHATS,
      rounds,
      computerDelayMs: COMPUTER_DELAY_MS,
      phoneDelayMs: PHONE_DELAY_MS,
    },
    machine: `${NodeOS.cpus()[0]?.model}, ${Math.round(NodeOS.totalmem() / 2 ** 30)} GB, load ${NodeOS.loadavg()[0]!.toFixed(1)}`,
    readings,
  };
  process.stdout.write(`${table(result, CONNECT_LIMITS)}\n`);
  if (flags.trace)
    for (const [name, steps] of traces) {
      process.stdout.write(`\n${name}\n`);
      for (const step of steps)
        process.stdout.write(`${`${Math.round(step.at)}`.padStart(7)}  ${step.what}\n`);
    }
  if (flags.out) NodeFS.writeFileSync(flags.out, `${JSON.stringify(result, null, 2)}\n`);
  for (const name of overLimit(result, CONNECT_LIMITS)) {
    const { label, limit } = CONNECT_LIMITS[name]!;
    process.stdout.write(`over its limit: ${label} (${limit})\n`);
    process.exitCode = 1;
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => void stop().then(() => process.exit(130)));

try {
  await main();
} catch (error) {
  if (NodeFS.existsSync(computer.serverLog))
    say(NodeFS.readFileSync(computer.serverLog, "utf8").slice(-2_000));
  say(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
} finally {
  await stop();
}
process.exit();
