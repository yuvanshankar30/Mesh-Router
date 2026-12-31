import { presentThreadShell } from "@meshrouter/client-runtime/state/models";
import { resolveThreadListStatus } from "@meshrouter/client-runtime/state/thread-status";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@meshrouter/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { listedComputersAtom, offlineComputersAtom } from "../computers";
import { environmentPresentations } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import { connectionCatalogDisplayUrl } from "@meshrouter/client-runtime/connection";
import {
  computerFromUrl,
  deletedIds,
  documentId,
  keyOf,
  newestSessions,
  offlineSessions,
  rereadDelay,
  safeText,
  sessionStatus,
  summaryOf,
  WriteScheduler,
  type Computer,
  type LiveComputer,
  type SavedSession,
  type WriteOp,
} from "./logic";
import { batchesOf, readSaved, writeSaved } from "./remote";
import { useOfflineRows } from "./store";

const clientStateAtom = Atom.make((get) => {
  const providers = get(environmentPresentations.providersByEnvironmentAtom);
  return [...get(environmentPresentations.presentationsAtom)].map(
    ([environmentId, presentation]) => ({
      environmentId,
      computer: computerFromUrl(connectionCatalogDisplayUrl(presentation.entry)),
      phase: presentation.connection.phase,
      shell: get(environmentShell.stateValueAtom(environmentId)),
      providers: providers.get(environmentId),
    }),
  );
});

type ClientState = ReturnType<typeof readState>;
const readState = () => appAtomRegistry.get(clientStateAtom);

const statusByThread = new WeakMap<OrchestrationV2ThreadShell, SavedSession["status"]>();
function statusOf(environmentId: EnvironmentId, thread: OrchestrationV2ThreadShell) {
  let status = statusByThread.get(thread);
  if (status === undefined) {
    status = sessionStatus(resolveThreadListStatus(presentThreadShell(environmentId, thread)));
    statusByThread.set(thread, status);
  }
  return status;
}

/** Threads to save and the thread lists to delete against, from connected computers only. */
function readLive(state: ClientState, saved: ReadonlyMap<string, SavedSession>) {
  const sessions = new Map<string, SavedSession>();
  const live = new Map<Computer, LiveComputer>();
  for (const { environmentId, computer, phase, shell, providers } of state) {
    const snapshot = Option.getOrNull(shell.snapshot);
    if (computer === null || phase !== "connected" || shell.status !== "live" || !snapshot) {
      continue;
    }
    const present = new Set<string>();
    for (const thread of [...snapshot.threads, ...snapshot.archivedThreads]) {
      present.add(thread.id);
      const id = documentId(computer, thread.id);
      if (
        id === null ||
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        thread.lineage.relationshipToParent === "subagent"
      ) {
        continue;
      }
      const provider = providers?.find((p) => p.instanceId === thread.providerInstanceId);
      const stored = saved.get(id);
      sessions.set(id, {
        sessionId: thread.id,
        computer,
        title: safeText(thread.title, 200) || "untitled",
        status: statusOf(environmentId, thread),
        // Providers can arrive after the threads; keep the stored names until they do.
        provider: (provider?.driver ?? stored?.provider ?? "").slice(0, 50),
        accountLabel: provider
          ? safeText(provider.displayName ?? provider.instanceId, 100)
          : (stored?.accountLabel ?? ""),
        createdAt: new Date(thread.createdAt.epochMilliseconds).toISOString(),
        updatedAt: new Date(thread.updatedAt.epochMilliseconds).toISOString(),
        summary: summaryOf(thread.title),
      });
    }
    live.set(computer, {
      present,
      removed: shell.removedAt as ReadonlyMap<string, number>,
      olderSettledBefore: snapshot.olderSettled?.before ?? null,
    });
  }
  return { sessions, live };
}

const warn = (code: unknown) =>
  // The code alone: an error object can carry request details.
  console.warn("Saved sessions:", typeof code === "string" ? code : "failed");

export async function run(): Promise<void> {
  const saved = new Map<string, SavedSession>();
  const scheduler = new WriteScheduler(saved, localStorage);
  let leader = false;
  let loadedAt: number | null = null;
  let loadFailedAt = Number.NEGATIVE_INFINITY;
  // The gate refused this session. The page is then cleared and reloaded, so nothing starts again.
  let signedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerAt = Infinity;
  let busy = false;
  let offlineBefore = "";
  let offlineSince = 0;

  let previousList: string | null = null;
  const refused = new Set<Computer>();
  const load = async (now: number, known: ReadonlySet<Computer>) => {
    const answer = await readSaved(fetch, known);
    if (answer.kind === "signed-out") signedOut = true;
    else if (answer.kind === "failed") {
      loadFailedAt = now;
      if (loadedAt === null) useOfflineRows.setState({ unreadable: true });
      schedule(60_000);
      warn(answer.code);
    } else {
      useOfflineRows.setState({ unreadable: false });
      saved.clear();
      for (const row of answer.rows) {
        const id = documentId(row.computer, row.sessionId);
        if (id !== null) saved.set(id, row);
      }
      loadedAt = now;
    }
  };

  const write = async (ops: WriteOp[]) => {
    const answer = await writeSaved(fetch, ops);
    if (answer === "signed-out") signedOut = true;
    if (answer === "unknown-computer") {
      const computer = keyOf(ops[0]!.id)!.computer;
      refused.add(computer);
      for (const [id, row] of saved) if (row.computer === computer) saved.delete(id);
    }
    if (answer === "written" || answer === "failed") {
      for (const op of ops) scheduler.settle(op, answer === "written", Date.now());
    }
    if (answer !== "written") warn(answer);
  };

  const schedule = (delay: number) => {
    const at = Date.now() + delay;
    if (at >= timerAt) return;
    clearTimeout(timer);
    timerAt = at;
    timer = setTimeout(() => void pass().catch(warn), delay);
  };

  const pass = async () => {
    timerAt = Infinity;
    if (busy) return schedule(1_000);
    busy = true;
    try {
      if (signedOut) return useOfflineRows.setState({ rows: [] });
      const listedIds = appAtomRegistry.get(listedComputersAtom);
      if (listedIds === null) return;
      if (listedIds !== previousList) {
        previousList = listedIds;
        refused.clear();
        loadedAt = null;
      }
      const known = new Set(listedIds.split(",").filter((id) => id && !refused.has(id)));
      const state = readState().filter(({ computer }) => computer !== null && known.has(computer));
      // For a browser that has no environment for a computer yet.
      const gateOffline = appAtomRegistry.get(offlineComputersAtom).split(",").filter(Boolean);
      const offline = new Set(
        [...known].sort().filter((computer) => {
          const own = state.filter((entry) => entry.computer === computer);
          if (own.length === 0) return gateOffline.includes(computer);
          return own.every((e) => e.phase !== "connected" && e.phase !== "connecting");
        }),
      );
      const now = Date.now();
      // The leader needs the stored copies to skip unchanged ones; other tabs only to list them.
      // Another device may have saved more before a computer dropped, so that needs a reread.
      const offlineKey = [...offline].join();
      if (offlineKey !== offlineBefore) offlineSince = now;
      offlineBefore = offlineKey;
      let wait = 0;
      if (loadedAt !== null) {
        const stale = offline.size > 0 && loadedAt < offlineSince;
        wait = stale ? rereadDelay(now, offlineSince, loadedAt) : Infinity;
      } else if (!leader && offline.size === 0) wait = Infinity;
      if (wait === 0) wait = Math.max(0, loadFailedAt + 60_000 - now);
      if (wait === 0) await load(now, known);
      else if (wait !== Infinity) schedule(wait);

      if (appAtomRegistry.get(listedComputersAtom) !== listedIds) return schedule(0);
      if (leader && loadedAt !== null && !signedOut) {
        const { sessions, live } = readLive(state, saved);
        for (const [id, session] of newestSessions(sessions, saved)) {
          scheduler.upsert(id, session, now);
        }
        for (const id of deletedIds(saved, live)) scheduler.remove(id, now);
        for (const batch of batchesOf(scheduler.take(now), known)) {
          if (signedOut || appAtomRegistry.get(listedComputersAtom) !== listedIds) break;
          if (!refused.has(keyOf(batch[0]!.id)!.computer)) await write(batch);
        }
        const delay = scheduler.nextDelay(Date.now());
        if (delay !== null) schedule(Math.max(delay, 1_000));
      }
      if (signedOut) return useOfflineRows.setState({ rows: [] });

      if (appAtomRegistry.get(listedComputersAtom) !== listedIds) return schedule(0);
      const listed = new Set<string>();
      for (const { shell } of state) {
        for (const thread of Option.getOrNull(shell.snapshot)?.threads ?? []) listed.add(thread.id);
      }
      useOfflineRows.setState({
        rows: offlineSessions(saved.values(), offline, listed).map((session) => ({
          ...session,
          environmentId:
            state.find((entry) => entry.computer === session.computer)?.environmentId ?? null,
        })),
      });
    } finally {
      busy = false;
    }
  };

  // Streaming turns change the shell many times a second; one pass a second is enough.
  appAtomRegistry.subscribe(clientStateAtom, () => schedule(1_000));
  appAtomRegistry.subscribe(listedComputersAtom, () => {
    useOfflineRows.setState({ rows: [] });
    schedule(0);
  });
  appAtomRegistry.subscribe(offlineComputersAtom, () => schedule(1_000));
  // One tab writes, so open tabs do not multiply writes. The lock passes on when it closes.
  void navigator.locks?.request("meshrouter-saved-sessions", () => {
    leader = true;
    loadedAt = null;
    schedule(1_000);
    return new Promise<never>(() => {});
  });
  await pass();
}
