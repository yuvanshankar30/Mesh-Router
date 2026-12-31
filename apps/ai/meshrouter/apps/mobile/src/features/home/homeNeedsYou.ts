import type { EnvironmentThreadShell } from "@meshrouter/client-runtime/state/shell";
import { effectiveSnoozed } from "@meshrouter/client-runtime/state/thread-settled";
import { resolveProjectFolderDot } from "@meshrouter/client-runtime/state/thread-list";
import type { ThreadListRowStatusInput } from "@meshrouter/client-runtime/state/thread-status";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ScopedProjectRef } from "@meshrouter/contracts/environment";

import { scopedThreadKey } from "../../lib/scopedEntities";

export interface HomeNeedsYouScope {
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef> | null;
}

export interface HomeNeedsYouShelves {
  readonly now: string;
  /** A settled chat with a queued message is listed outside Settled. */
  readonly queuedThreadKeys: ReadonlySet<string>;
}

type HomeNeedsYouThread = ThreadListRowStatusInput &
  Parameters<typeof effectiveSnoozed>[0] &
  Pick<
    EnvironmentThreadShell,
    "id" | "environmentId" | "projectId" | "archivedAt" | "settledOverride"
  >;

/** Snoozed and settled chats were set aside, so they do not ask for the person. */
function isSetAside(thread: HomeNeedsYouThread, shelves: HomeNeedsYouShelves): boolean {
  if (effectiveSnoozed(thread, { now: shelves.now })) return true;
  return (
    thread.settledOverride === "settled" &&
    !shelves.queuedThreadKeys.has(scopedThreadKey(thread.environmentId, thread.id))
  );
}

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
  shelves: HomeNeedsYouShelves,
): T[] {
  return threads.filter(
    (thread) =>
      matchesScope(thread, scope) && !isSetAside(thread, shelves) && homeThreadNeedsYou(thread),
  );
}

export function homeNeedsYouDelegatedChildren<T extends HomeNeedsYouThread>(
  children: ReadonlyMap<string, ReadonlyArray<T>>,
  scope: HomeNeedsYouScope,
  shelves: HomeNeedsYouShelves,
): ReadonlyMap<string, ReadonlyArray<T>> {
  const matching = new Map<string, ReadonlyArray<T>>();
  for (const [key, rows] of children) {
    // Helpers follow the same set-aside rule as the chats above them.
    const kept = homeNeedsYouThreads(rows, scope, shelves);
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

const NOTHING_COLLAPSED: ReadonlySet<string> = new Set();

/**
 * The filter opens every folder and Pinned, so no chat it counts hides behind a heading. Headings
 * then fold nothing: a tap would change the saved folds without showing it.
 */
export function homeNeedsYouFolds<Heading>(
  filtering: boolean,
  folds: {
    readonly collapsedKeys: ReadonlySet<string>;
    readonly toggledGroupKeys: ReadonlySet<string> | undefined;
    readonly toggleFolder: ((foldKey: string) => void) | undefined;
    readonly toggleGroup: ((heading: Heading) => void) | undefined;
  },
): typeof folds {
  return filtering
    ? {
        collapsedKeys: NOTHING_COLLAPSED,
        toggledGroupKeys: undefined,
        toggleFolder: undefined,
        toggleGroup: undefined,
      }
    : folds;
}
