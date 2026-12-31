import type { EnvironmentConnectionPhase } from "@meshrouter/client-runtime/connection";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";

interface SettingsEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: object | null;
}

/**
 * The computers Settings can show, and the one it does. The chosen one stays through a short loss
 * of connection, so an account being edited is not closed.
 */
export function settingsEnvironment<E extends SettingsEnvironment>(
  environments: ReadonlyArray<E>,
  chosenId: EnvironmentId | null,
  primaryId: EnvironmentId | null,
): {
  readonly online: ReadonlyArray<E>;
  readonly offline: ReadonlyArray<E>;
  readonly environment: E | undefined;
  /** Computers are known, but none has sent its settings or turned out to be off yet. */
  readonly unanswered: boolean;
} {
  const known = environments.filter(({ serverConfig }) => serverConfig !== null);
  const online = known.filter(({ connection }) => connection.phase === "connected");
  const environment =
    known.find(
      ({ environmentId, connection: { phase } }) =>
        environmentId === chosenId &&
        (phase === "connected" || phase === "connecting" || phase === "reconnecting"),
    ) ??
    online.find(({ environmentId }) => environmentId === primaryId) ??
    online[0];
  // Only those trying to connect can be retried: not one switched off here or one that can't
  // connect. One never connected from here has no settings yet and still counts.
  const offline = environments.filter(
    (candidate) =>
      candidate !== environment &&
      ["offline", "error", "reconnecting"].includes(candidate.connection.phase),
  );
  const unanswered = !environment && offline.length === 0 && environments.length > 0;
  return { online, offline, environment, unanswered };
}
