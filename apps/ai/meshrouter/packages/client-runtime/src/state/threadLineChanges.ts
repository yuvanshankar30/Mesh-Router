import type {
  OrchestrationV2ThreadChanges,
  OrchestrationV2ThreadShell,
} from "@meshrouter/contracts/orchestrationV2";

export interface ThreadLineChanges extends OrchestrationV2ThreadChanges {
  /** `pull-request`: against its base. `chat`: summed over the chat's turns. */
  readonly source: "pull-request" | "chat";
}

/** Both counts, or null when the host left one out or nothing changed. */
export const knownLineChanges = (
  counts:
    | { readonly additions?: number | undefined; readonly deletions?: number | undefined }
    | null
    | undefined,
): OrchestrationV2ThreadChanges | null =>
  counts?.additions === undefined ||
  counts.deletions === undefined ||
  counts.additions + counts.deletions === 0
    ? null
    : { additions: counts.additions, deletions: counts.deletions };

export function resolveThreadLineChanges(input: {
  readonly pullRequest: OrchestrationV2ThreadChanges | null | undefined;
  readonly thread: Pick<OrchestrationV2ThreadShell, "changes">;
}): ThreadLineChanges | null {
  const pullRequest = knownLineChanges(input.pullRequest);
  if (pullRequest !== null) return { ...pullRequest, source: "pull-request" };
  const chat = knownLineChanges(input.thread.changes);
  return chat === null ? null : { ...chat, source: "chat" };
}
