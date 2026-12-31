// Gives the Apple Watch app its own key for each computer added by address, so that it needs no website.
// The list lives in this iPhone's Keychain, kept by modules/meshrouter-watch, which hands it over Apple's
// phone link also while no JavaScript runs. Never log an entry or put one in a message.
import { RemoteEnvironmentAuthorization } from "@meshrouter/client-runtime/authorization";
import {
  credentialConnectionId,
  isGateTarget,
  type PreparedConnection,
} from "@meshrouter/client-runtime/connection";
import { ManagedRelay } from "@meshrouter/client-runtime/relay";
import { executeAuthenticatedEnvironmentHttpRequest } from "@meshrouter/client-runtime/state/environmentHttpAuth";
import { createRuntimeCommand, runAtomCommand } from "@meshrouter/client-runtime/state/runtime";
import {
  AuthAccessTokenType,
  AuthEnvironmentBootstrapTokenType,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthTokenExchangeGrantType,
} from "@meshrouter/contracts/auth";
import { AuthSessionId, type EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { requireOptionalNativeModule } from "expo";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { AppState } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../state/atom-registry";
import { authEnvironment } from "../state/auth";
import { environmentSession } from "../state/session";

interface WatchComputer {
  readonly id: string;
  readonly label: string;
  readonly address: string;
  readonly key: string;
  readonly sessionId: string;
  readonly ends: string;
  /** The key before this one, which a Watch out of the iPhone's reach still uses until it ends. */
  readonly previous?: string;
  /** This iPhone's own session there when it made the key. The key ends with it. */
  readonly madeBy?: string;
  /** The pairing that session belongs to. Another address paired by itself has its own session. */
  readonly madeWith?: string;
  /** Someone removed "Apple Watch" on that computer. No new key until the computer is added again. */
  readonly removed?: true;
}

interface WatchLink {
  /** Whether a Watch with the app is paired. */
  watchReady(): boolean;
  /** The saved list, or null for none. Throws while the Keychain is locked. */
  computers(): string | null;
  setComputers(json: string): void;
  addListener(event: "onWatchChange", listener: () => void): { remove(): void };
}

const LABEL = "Apple Watch";
const SCOPES = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope] as const;
const RENEW_BEFORE_MS = 10 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8_000;

/** The computers added by address, each with its live connection. Null until they are read. */
const directAtom = Atom.make((get) => {
  const { isReady, entries } = get(environmentCatalog.catalogValueAtom);
  if (!isReady) return null;
  return [...entries]
    .filter(([, entry]) => !isGateTarget(entry.target))
    .map(([id, entry]) => {
      const state = AsyncResult.getOrElse(get(environmentCatalog.stateAtom(id)), () => null);
      const prepared = get(environmentSession.preparedConnectionValueAtom(id));
      return {
        id,
        label: entry.target.label,
        connection: state?.phase === "connected" ? Option.getOrNull(prepared) : null,
      };
    });
}).pipe(Atom.withLabel("mobile:watch-computers"));

/** Null on a route the Watch can't take: a website's, a tunnel's or MeshRouter Connect's. */
function watchAddress({ target, httpBaseUrl }: PreparedConnection): string | null {
  if (target._tag !== "BearerConnectionTarget" && target._tag !== "PrimaryConnectionTarget")
    return null;
  return isGateTarget(target) ? null : new URL(httpBaseUrl).origin;
}

const pairingOf = ({ target }: PreparedConnection) =>
  target._tag === "BearerConnectionTarget"
    ? credentialConnectionId(target.connectionId)
    : undefined;

/** Ends a key over a connection that may belong to a computer no longer saved here. */
const revokeSession = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:watch-computers:revoke",
  execute: Effect.fn("watchComputers.revoke")(function* (input: {
    readonly prepared: PreparedConnection;
    readonly sessionId: string;
  }) {
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared: input.prepared,
      signer: yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner),
      remoteAuthorization: yield* Effect.serviceOption(
        RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
      ),
      group: "auth",
      method: "POST",
      url: (urls) => urls.revokeClient(),
      timeoutMs: TIMEOUT_MS,
      request: ({ client, headers }) =>
        client.revokeClient({
          headers,
          payload: { sessionId: AuthSessionId.make(input.sessionId) },
        }),
    });
  }),
});

/** This iPhone's own session on a computer. */
const readOwnSession = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:watch-computers:own-session",
  execute: Effect.fn("watchComputers.ownSession")(function* (prepared: PreparedConnection) {
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer: yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner),
      remoteAuthorization: yield* Effect.serviceOption(
        RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
      ),
      group: "auth",
      method: "GET",
      url: (urls) => urls.session(),
      timeoutMs: TIMEOUT_MS,
      request: ({ client, headers }) => client.session({ headers }),
    });
  }),
});

/** Undefined while the computer does not say. */
async function ownSessionId(prepared: PreparedConnection): Promise<string | undefined> {
  const session = await runAtomCommand(appAtomRegistry, readOwnSession, prepared, {
    reportFailure: false,
  });
  return session._tag === "Success" ? session.value.sessionId : undefined;
}

/** Never sends this phone's own cookies, and never throws what it sent. */
async function ask(address: string, path: string, init: RequestInit): Promise<any> {
  const response = await fetch(`${address}${path}`, {
    ...init,
    credentials: "omit",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The computer answered ${response.status}.`);
  return response.json();
}

const sessionOf = (address: string, key: string) =>
  ask(address, "/api/auth/session", { headers: { authorization: `Bearer ${key}` } });

/** Null while the computer can't be asked. */
async function isRefused(address: string, key: string): Promise<boolean | null> {
  try {
    return (await sessionOf(address, key)).authenticated !== true;
  } catch {
    return null;
  }
}

async function makeKey(id: EnvironmentId, address: string, connection: PreparedConnection) {
  const madeBy = await ownSessionId(connection);
  const code = await runAtomCommand(
    appAtomRegistry,
    authEnvironment.createPairingCredential,
    { environmentId: id, input: { label: LABEL, scopes: [...SCOPES] } },
    { reportFailure: false },
  );
  if (code._tag === "Failure") return null;
  try {
    const { access_token: key } = await ask(address, "/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: AuthTokenExchangeGrantType,
        subject_token: code.value.credential,
        subject_token_type: AuthEnvironmentBootstrapTokenType,
        requested_token_type: AuthAccessTokenType,
        scope: SCOPES.join(" "),
        client_label: LABEL,
        client_device_type: "mobile",
        client_os: "watchOS",
      }).toString(),
    });
    const { sessionId, expiresAt } = await sessionOf(address, key);
    return typeof key === "string" && typeof sessionId === "string" && typeof expiresAt === "string"
      ? { key, sessionId, ends: expiresAt, madeBy, madeWith: pairingOf(connection) }
      : null;
  } catch {
    return null;
  }
}

export function installWatchComputers(): () => void {
  const link = requireOptionalNativeModule<WatchLink>("MeshRouterWatch");
  if (!link) return () => {};

  /** The last connection to each computer, for ending its key after it was removed here. */
  const connections = new Map<string, PreparedConnection>();
  /** Computers that accepted their key since the app was last opened. */
  const accepted = new Set<string>();
  let stopped = false;

  /** Null while the Keychain is locked: nothing is known then, so nothing is changed. */
  const read = (): ReadonlyArray<WatchComputer> | null => {
    try {
      const saved = link.computers();
      return saved === null ? [] : JSON.parse(saved);
    } catch {
      return null;
    }
  };
  const save = (list: ReadonlyArray<WatchComputer>): boolean => {
    try {
      link.setComputers(JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  };
  const end = (prepared: PreparedConnection | undefined, sessionId: string) => {
    // Off or out of reach: the key then ends on its own day, and can be removed there.
    if (prepared)
      void runAtomCommand(
        appAtomRegistry,
        revokeSession,
        { prepared, sessionId },
        { reportFailure: false },
      );
  };
  const endAll = (prepared: PreparedConnection | undefined, saved: WatchComputer) => {
    if (!saved.removed) end(prepared, saved.sessionId);
    if (saved.previous) end(prepared, saved.previous);
  };
  const directNow = () => appAtomRegistry.get(directAtom);

  /** At once and before anything is asked: a computer removed here goes from the Watch. */
  const dropRemoved = () => {
    const direct = directNow();
    const list = direct && read();
    if (!list) return;
    const removed = list.filter(({ id }) => !direct.some((one) => one.id === id));
    if (removed.length > 0 && save(list.filter((one) => !removed.includes(one)))) {
      for (const one of removed) endAll(connections.get(one.id), one);
    }
    for (const id of connections.keys()) {
      if (!direct.some((one) => one.id === id)) {
        connections.delete(id);
        accepted.delete(id);
      }
    }
  };

  const markRemoved = (saved: WatchComputer, connection: PreparedConnection) => {
    const list = read();
    if (stopped || !list?.some((one) => one.id === saved.id && one.key === saved.key)) return;
    const { previous: _, ...rest } = saved;
    const marked: WatchComputer = { ...rest, key: "", removed: true };
    if (save(list.map((one) => (one.id === saved.id ? marked : one))) && saved.previous)
      end(connection, saved.previous);
  };

  const update = async (id: EnvironmentId, label: string, connection: PreparedConnection) => {
    const address = watchAddress(connection);
    const saved = read()?.find((one) => one.id === id);
    if (address === null || saved?.removed) return;
    let left = saved ? Date.parse(saved.ends) - Date.now() : 0;
    // Made by a session this iPhone no longer has, so it would not end with this iPhone.
    let outdated = false;
    if (saved && left > 0 && !accepted.has(id)) {
      const refused = await isRefused(address, saved.key);
      const own = refused === null ? undefined : await ownSessionId(connection);
      // Over another pairing a different session says nothing: the first one can still be there.
      outdated =
        own !== undefined &&
        own !== saved.madeBy &&
        (saved.madeWith === undefined || saved.madeWith === pairingOf(connection));
      if (refused === true) {
        // Before its last day only a person ends a key. Making another would undo that, unless
        // they removed this iPhone and connected it again.
        if (saved.madeBy !== undefined && own === undefined) return;
        if (saved.madeBy === undefined || !outdated) return markRemoved(saved, connection);
        left = 0;
      }
      if (refused === false) accepted.add(id);
    }
    const renew = left <= 0 || (accepted.has(id) && (outdated || left < RENEW_BEFORE_MS));
    const made = renew ? await makeKey(id, address, connection) : null;
    // Read again: the computer or the list may have changed while it was asked.
    const list = read();
    const still = directNow()?.some((one) => one.id === id) === true;
    if (!list || stopped || !still || (!made && !saved)) {
      if (made) end(connection, made.sessionId);
      return;
    }
    const previous = made && saved && left > 0 ? { previous: saved.sessionId } : null;
    const next = { ...saved, ...made, ...previous, id, label, address } as WatchComputer;
    if (saved && JSON.stringify(next) === JSON.stringify(saved)) return;
    const others = list.filter((one) => one.id !== id);
    const kept = save([...others, next].sort((a, b) => a.id.localeCompare(b.id)));
    if (!made) return;
    if (!kept) return end(connection, made.sessionId);
    accepted.add(id);
  };

  let running = false;
  let again = false;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    do {
      again = false;
      if (stopped || !link.watchReady() || read() === null) break;
      await Promise.all(
        (directNow() ?? []).map(async ({ id, label, connection }) => {
          if (connection) await update(id, label, connection).catch(() => {});
        }),
      );
    } while (again);
    running = false;
  };

  const changed = () => {
    for (const { id, connection } of directNow() ?? [])
      if (connection) connections.set(id, connection);
    dropRemoved();
    void run();
  };
  const stopDirect = appAtomRegistry.subscribe(directAtom, changed, { immediate: true });
  const watch = link.addListener("onWatchChange", changed);
  const app = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    // The Watch sends people here when a computer refused its key, so each is asked again.
    accepted.clear();
    changed();
  });
  return () => {
    stopped = true;
    stopDirect();
    watch.remove();
    app.remove();
  };
}
