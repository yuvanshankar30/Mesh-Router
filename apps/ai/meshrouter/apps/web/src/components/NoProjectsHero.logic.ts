import type { EnvironmentPresentation } from "../state/environments";

/** Computers that refused the connection, and whether that leaves none to work on. */
export function connectionFailures<
  E extends {
    readonly entry: Pick<EnvironmentPresentation["entry"], "enabled">;
    readonly connection: Pick<EnvironmentPresentation["connection"], "phase">;
  },
>(environments: ReadonlyArray<E>) {
  const failed = environments.filter(
    ({ entry, connection }) => entry.enabled && connection.phase === "error",
  );
  return {
    failed,
    allFailed:
      failed.length > 0 && !environments.some(({ connection }) => connection.phase === "connected"),
  };
}
