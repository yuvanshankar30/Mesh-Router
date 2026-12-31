/**
 * Which agents belong to a chat's job, and which of them are at work, read from the computers'
 * shell lists. The same rules as `buildJobTree` in the apps
 * (packages/client-runtime/src/state/jobTree.ts): change both.
 *
 * Imports nothing: the gate (apps/ai/gate) bundles this file by its path.
 */
export type JobThread = {
  readonly id: string;
  readonly creationSource?: string | undefined;
  readonly status?: string | undefined;
  readonly latestRunId?: string | null | undefined;
  readonly activeRunId?: string | null | undefined;
  readonly activityRunStatus?: string | null | undefined;
  readonly pendingBackgroundTasks?:
    | ReadonlyArray<{
        readonly kind?: string | undefined;
        readonly awaited?: boolean | undefined;
      }>
    | undefined;
  readonly archivedAt?: string | null | undefined;
  readonly lineage?:
    | {
        readonly parentThreadId?: string | null | undefined;
        readonly relationshipToParent?: string | null | undefined;
        readonly rootThreadId?: string | undefined;
        readonly sideChat?: boolean | undefined;
      }
    | undefined;
  /** The thread on a linked computer that handed this one its task. */
  readonly delegatedFrom?: { readonly threadId: string } | undefined;
};

export type Agent<C extends string, T extends JobThread> = {
  computer: C;
  thread: T;
  /** False for a provider's own agent, and for one that may belong to another chat. */
  stoppable: boolean;
  /** Whether it ends when every stoppable agent is stopped: a provider's own ends with its parent. */
  ends: boolean;
};

type Listed<C extends string, T extends JobThread> = Omit<Agent<C, T>, "stoppable" | "ends">;

const ACTIVE = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/** Whether an agent works, or waits on its own background work after its turn ended. */
export function isRunning(thread: JobThread): boolean {
  // Commands and monitors left running, a dev server say, hold a thread only when it awaits them.
  const held =
    thread.status !== "failed" &&
    (thread.pendingBackgroundTasks ?? []).some(
      (task) => task.awaited || task.kind === "subagent" || task.kind === "background_task",
    );
  if (held) return true;
  if (thread.latestRunId === null && thread.activityRunStatus == null) return false;
  return ACTIVE.has(thread.activityRunStatus ?? thread.status ?? "");
}

/** A provider's own agent, which has no run of its own to stop. */
const isProviderOwn = (thread: JobThread): boolean =>
  thread.lineage?.relationshipToParent === "subagent" && thread.creationSource === "provider";

/** The chat's helpers, their helpers and so on, each once, parents before their own helpers. */
export function jobAgents<C extends string, T extends JobThread>(
  root: { computer: C; thread: string },
  computers: ReadonlyMap<C, ReadonlyArray<T>>,
): Agent<C, T>[] {
  const key = (computer: string, id: string) => `${computer}/${id}`;
  const listed = new Map<string, T>();
  for (const [computer, threads] of computers)
    for (const thread of threads) listed.set(key(computer, thread.id), thread);

  const parentOf = (computer: C, thread: T): string | undefined => {
    const from = thread.delegatedFrom?.threadId;
    if (from !== undefined) {
      // Thread ids are unique, so the computer that lists this one is the one that delegated.
      const others = [...computers.keys()].filter((one) => one !== computer);
      const found = [...others, computer].find(
        (one) => listed.get(key(one, from))?.archivedAt === null,
      );
      if (found !== undefined) return key(found, from);
    }
    const { relationshipToParent, parentThreadId } = thread.lineage ?? {};
    return relationshipToParent === "subagent" && parentThreadId
      ? key(computer, parentThreadId)
      : undefined;
  };

  const children = new Map<string, Listed<C, T>[]>();
  const loaded = new Set<string>();
  for (const [computer, threads] of computers) {
    for (const thread of threads) {
      if (thread.archivedAt) continue;
      const parent = parentOf(computer, thread);
      if (parent === undefined) continue;
      loaded.add(key(computer, thread.id));
      const siblings = children.get(parent);
      if (siblings) siblings.push({ computer, thread });
      else children.set(parent, [{ computer, thread }]);
    }
  }

  const rootKey = key(root.computer, root.thread);
  const seen = new Set([rootKey]);
  const agents: Agent<C, T>[] = [];
  const visit = ({ computer, thread }: Listed<C, T>, ours: boolean, parentEnds = false) => {
    const at = key(computer, thread.id);
    if (seen.has(at) || thread.lineage?.sideChat === true) return;
    seen.add(at);
    const stoppable = ours && !isProviderOwn(thread);
    const ends = stoppable || parentEnds;
    agents.push({ computer, thread, stoppable, ends });
    // Only a running agent is sent a stop, so a finished one ends nothing under it.
    children.get(at)?.forEach((child) => visit(child, ours, ends && isRunning(thread)));
  };
  children.get(rootKey)?.forEach((child) => visit(child, true));

  // A fork and a side chat share their source's family root, but their agents are their own.
  // Undefined when the line ends at a thread that is not listed: an archived fork, or a helper.
  const isOurs = (thread: T): boolean | undefined => {
    const walked = new Set<string>();
    let id = thread.lineage?.parentThreadId;
    while (id && !walked.has(id)) {
      if (id === root.thread) return true;
      walked.add(id);
      const lineage = listed.get(key(root.computer, id))?.lineage;
      if (lineage === undefined) return undefined;
      if (lineage.relationshipToParent !== "subagent" || lineage.sideChat === true) return false;
      id = lineage.parentThreadId;
    }
    return undefined;
  };

  // An agent whose parent is not listed, an archived one say, still shows under its family's chat.
  // It can be stopped from there only when its line surely leads to that chat.
  for (const [parent, list] of children) {
    if (parent === rootKey || loaded.has(parent)) continue;
    for (const agent of list) {
      if (agent.computer === root.computer && agent.thread.lineage?.rootThreadId === root.thread) {
        const ours = isOurs(agent.thread);
        if (ours !== false) visit(agent, ours === true);
      }
    }
  }
  return agents;
}
