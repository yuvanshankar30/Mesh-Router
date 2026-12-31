// The rules for opening a computer's local servers on this device, apart from the app's state so
// they can be tested on their own.
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { DiscoveredLocalServer } from "@meshrouter/contracts/preview";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

/** The servers the chat's agent or terminals started, one per port, in port order. */
export function threadLocalServers(
  servers: ReadonlyArray<DiscoveredLocalServer>,
  threadId: ThreadId,
): ReadonlyArray<DiscoveredLocalServer> {
  const byPort = new Map<number, DiscoveredLocalServer>();
  for (const server of servers) {
    if (server.terminal?.threadId === threadId || server.agent?.threadId === threadId) {
      byPort.set(server.port, server);
    }
  }
  return [...byPort.values()].sort((left, right) => left.port - right.port);
}

/** The port `text` names, 1 to 65535, or null. */
export function parsePort(text: string): number | null {
  const digits = text.trim();
  const port = /^\d+$/.test(digits) ? Number(digits) : 0;
  return port >= 1 && port <= 65535 ? port : null;
}

/**
 * What the address bar's text stands for: a bare port, with or without a path, is the computer's
 * localhost. Null for a number that is no port; anything else is left as typed.
 */
export function typedAddress(text: string): string | null {
  const bare = /^(\d+)([/?#].*)?$/.exec(text.trim());
  if (!bare) return text;
  const port = parsePort(bare[1]!);
  return port === null ? null : `http://localhost:${port}${bare[2] ?? ""}`;
}

/**
 * Which loopback ports a page on this device may reach: a server a chat on that computer started,
 * or a port the person allowed. A page could otherwise reach anything listening there.
 */
export function createLocalPortAccess<E>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly serversAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<
    AsyncResult.AsyncResult<{ readonly servers: ReadonlyArray<{ readonly port: number }> }, E>
  >;
}) {
  // Kept for the app's run only.
  const allowed = new Set<string>();
  return {
    allow(environmentId: EnvironmentId, port: number): void {
      allowed.add(`${environmentId}:${port}`);
    },
    isAllowed(environmentId: EnvironmentId, port: number): Promise<boolean> {
      if (allowed.has(`${environmentId}:${port}`)) return Promise.resolve(true);
      // Well inside the native proxy's 15 s limit, which the tunnel ticket read shares.
      return Effect.runPromise(
        AtomRegistry.getResult(input.registry, input.serversAtom(environmentId)).pipe(
          Effect.map((list) => list.servers.some((server) => server.port === port)),
          Effect.timeout("4 seconds"),
          Effect.orElseSucceed(() => false),
        ),
      );
    },
  };
}

/** Whether the computer has a live connection, allowing a moment for one to be read. */
export function readConnected<A, E>(
  registry: AtomRegistry.AtomRegistry,
  sessionAtom: Atom.Atom<AsyncResult.AsyncResult<Option.Option<A>, E>>,
): Promise<boolean> {
  return Effect.runPromise(
    AtomRegistry.toStream(registry, sessionAtom).pipe(
      Stream.filter((result) => Option.isSome(Option.flatten(AsyncResult.value(result)))),
      Stream.runHead,
      Effect.map(Option.isSome),
      Effect.timeout("1 second"),
      Effect.orElseSucceed(() => false),
    ),
  );
}

/**
 * What the native proxy gets for one connection: the tunnel URL, null when the computer is out of
 * reach, or "" when this device refuses the port. A refused port reads no tunnel ticket.
 */
export async function answerAccessRequest(input: {
  /** Absent where the native view does not name the port (Android), which keeps no port rule. */
  readonly port: number | undefined;
  readonly isAllowed: (port: number) => Promise<boolean>;
  /** Asked only about a refused port: with no connection there was no server list to be on. */
  readonly isConnected: () => Promise<boolean>;
  readonly readTunnelUrl: () => Promise<string | null>;
  readonly onBlocked?: ((port: number) => void) | undefined;
  readonly onAccess?: ((available: boolean) => void) | undefined;
}): Promise<string | null> {
  if (input.port !== undefined && !(await input.isAllowed(input.port))) {
    if (!(await input.isConnected())) {
      input.onAccess?.(false);
      return null;
    }
    input.onBlocked?.(input.port);
    return "";
  }
  const url = await input.readTunnelUrl();
  input.onAccess?.(url !== null);
  return url;
}
