import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  setDoc,
  Timestamp,
} from "firebase/firestore/lite";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { offlineComputersAtom } from "../computers";
import { environmentPresentations } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import { connectionCatalogDisplayUrl } from "@t3tools/client-runtime/connection";
import {
  computerFromUrl,
  deletedIds,
  documentId,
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
import { useOfflineRows } from "./store";

const COLLECTION = "ai_mesh_sessions";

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

const warn = (error: unknown) =>
  // The code alone: an error object can carry request details.
  console.warn("Saved sessions:", (error as { code?: string })?.code ?? "failed");

export async function run(): Promise<void> {
  const response = await fetch("/gate/session");
  if (!response.ok) return;
  const { firebase } = (await response.json()) as { firebase: Record<string, string> };
  const app = getApps()[0] ?? initializeApp(firebase);
  const auth = getAuth(app);
  const db = getFirestore(app);
  // Statically false in a production build, which drops the emulator addresses.
  if (import.meta.env.MODE === "emulator") {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
  }
  await auth.authStateReady();
  if (!auth.currentUser) return useOfflineRows.setState({ unreadable: true });

  const saved = new Map<string, SavedSession>();
  const scheduler = new WriteScheduler(saved, localStorage);
  let leader = false;
  let loadedAt: number | null = null;
  let loadFailedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerAt = Infinity;
  let busy = false;
  let offlineBefore = "";
  let offlineSince = 0;

  const load = async (now: number) => {
    try {
      const found = await getDocs(
        query(collection(db, COLLECTION), orderBy("updatedAt", "desc"), limit(500)),
      );
      saved.clear();
      for (const entry of found.docs) {
        const data = entry.data();
        saved.set(entry.id, {
          ...(data as SavedSession),
          createdAt: (data.createdAt as Timestamp).toDate().toISOString(),
          updatedAt: (data.updatedAt as Timestamp).toDate().toISOString(),
        });
      }
      loadedAt = now;
    } catch (error) {
      loadFailedAt = now;
      warn(error);
    }
  };

  const write = async (op: WriteOp) => {
    try {
      const reference = doc(db, COLLECTION, op.id);
      if (op.session === null) await deleteDoc(reference);
      else {
        await setDoc(reference, {
          ...op.session,
          createdAt: Timestamp.fromDate(new Date(op.session.createdAt)),
          updatedAt: Timestamp.fromDate(new Date(op.session.updatedAt)),
        });
      }
      scheduler.settle(op, true, Date.now());
    } catch (error) {
      scheduler.settle(op, false, Date.now());
      warn(error);
    }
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
      if (!auth.currentUser) return useOfflineRows.setState({ rows: [] });
      const state = readState();
      // For a browser that has no environment for a computer yet.
      const gateOffline = appAtomRegistry.get(offlineComputersAtom).split(",").filter(Boolean);
      const known = new Set([...gateOffline, ...state.flatMap((entry) => entry.computer ?? [])]);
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
      if (wait === 0 && now - loadFailedAt < 60_000) wait = 60_000;
      if (wait === 0) await load(now);
      else if (wait !== Infinity) schedule(wait);

      if (leader && loadedAt !== null) {
        const { sessions, live } = readLive(state, saved);
        for (const [id, session] of sessions) scheduler.upsert(id, session, now);
        for (const id of deletedIds(saved, live)) scheduler.remove(id, now);
        for (const op of scheduler.take(now)) await write(op);
        const delay = scheduler.nextDelay(Date.now());
        if (delay !== null) schedule(Math.max(delay, 1_000));
      }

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
  appAtomRegistry.subscribe(clientStateAtom, () => schedule(1_000), { immediate: true });
  auth.onAuthStateChanged(() => schedule(0));
  appAtomRegistry.subscribe(offlineComputersAtom, () => schedule(1_000));
  // One tab writes, so open tabs do not multiply writes. The lock passes on when it closes.
  void navigator.locks?.request("meshrouter-saved-sessions", () => {
    leader = true;
    loadedAt = null;
    schedule(1_000);
    return new Promise<never>(() => {});
  });
}
