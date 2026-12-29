import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveProjectFolderDot } from "@t3tools/client-runtime/state/thread-list";
import type { ThreadListRowStatusInput } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

export interface HomeNeedsYouScope {
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef> | null;
}

type HomeNeedsYouThread = ThreadListRowStatusInput &
  Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "archivedAt">;

function matchesScope(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "archivedAt">,
  scope: HomeNeedsYouScope,
): boolean {
  if (thread.archivedAt !== null) return false;
  if (scope.environmentId !== null && thread.environmentId !== scope.environmentId) return false;
  if (scope.projectRefs === null) return true;
  return scope.projectRefs.some(
    (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
  );
}

/** Approval, input, needs-you, request, limited or failed, using the shared row status rules. */
export function homeThreadNeedsYou(thread: ThreadListRowStatusInput): boolean {
  const dot = resolveProjectFolderDot([thread]);
  return dot === "attention" || dot === "failed";
}

export function homeNeedsYouThreads<T extends HomeNeedsYouThread>(
  threads: ReadonlyArray<T>,
  scope: HomeNeedsYouScope,
): T[] {
  return threads.filter((thread) => matchesScope(thread, scope) && homeThreadNeedsYou(thread));
}

export function homeNeedsYouDelegatedChildren<T extends HomeNeedsYouThread>(
  children: ReadonlyMap<string, ReadonlyArray<T>>,
  scope: HomeNeedsYouScope,
): ReadonlyMap<string, ReadonlyArray<T>> {
  const matching = new Map<string, ReadonlyArray<T>>();
  for (const [key, rows] of children) {
    const kept = homeNeedsYouThreads(rows, scope);
    if (kept.length > 0) matching.set(key, kept);
  }
  return matching;
}

export function homeNeedsYouProjectScopes<
  T extends HomeNeedsYouThread,
  S extends { readonly projectRefs: ReadonlyArray<ScopedProjectRef> },
>(scopes: ReadonlyArray<S>, threads: ReadonlyArray<T>): S[] {
  return scopes.filter((scope) =>
    threads.some((thread) =>
      scope.projectRefs.some(
        (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
      ),
    ),
  );
}
