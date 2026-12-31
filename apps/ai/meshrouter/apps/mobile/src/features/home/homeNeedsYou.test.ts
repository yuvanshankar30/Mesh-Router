import type { EnvironmentThreadShell } from "@meshrouter/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { makeThreadShellFixture } from "../../test-fixtures";
import {
  homeNeedsYouDelegatedChildren,
  homeNeedsYouFolds,
  homeNeedsYouProjectScopes,
  homeNeedsYouThreads,
  homeThreadNeedsYou,
  type HomeNeedsYouScope,
} from "./homeNeedsYou";

const localEnvironmentId = EnvironmentId.make("local");
const remoteEnvironmentId = EnvironmentId.make("remote");
const projectA = ProjectId.make("project-a");
const projectB = ProjectId.make("project-b");
const shelves = { now: "2026-06-02T00:00:00.000Z", queuedThreadKeys: new Set<string>() };

function makeThread(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    id: ThreadId.make(id),
    title: id,
    environmentId: localEnvironmentId,
    projectId: projectA,
    ...overrides,
  });
}

function runtimeWithStatus(
  status: "failed" | "running",
  lastErrorClass: "usage_limit" | null = null,
) {
  return {
    status,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: status === "failed" ? "failed" : null,
    lastErrorClass,
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
}

describe("home needs you", () => {
  it("keeps approval, input, needs-you, request, limited and failed threads", () => {
    const threads = [
      makeThread("approval", { hasPendingApprovals: true }),
      makeThread("input", { hasPendingUserInput: true }),
      makeThread("action", {
        hasPendingUserInput: true,
        pendingBackgroundTasks: [
          { taskId: "deploy", kind: "command", awaited: true, needsUserAction: true },
        ],
      }),
      makeThread("limited", { runtime: runtimeWithStatus("failed", "usage_limit") }),
      makeThread("request", { pendingGuestMessageCount: 1 }),
      makeThread("failed", { runtime: runtimeWithStatus("failed") }),
      makeThread("ready"),
      makeThread("working", { runtime: runtimeWithStatus("running") }),
      makeThread("unread", {
        latestRun: {
          runId: RunId.make("run-done"),
          status: "completed",
          requestedAt: null,
          startedAt: null,
          completedAt: "2026-06-01T00:00:00.000Z",
          assistantMessageId: null,
        },
        lastVisitedAt: "2025-12-31T00:00:00.000Z",
      }),
    ];

    expect(threads.map((thread) => homeThreadNeedsYou(thread))).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(
      homeNeedsYouThreads(threads, { environmentId: null, projectRefs: null }, shelves).map(
        (thread) => thread.id,
      ),
    ).toEqual(["approval", "input", "action", "limited", "request", "failed"]);
  });

  it("leaves out archived threads and respects the selected environment and project", () => {
    const localA = makeThread("local-a", { hasPendingApprovals: true });
    const localB = makeThread("local-b", {
      hasPendingUserInput: true,
      projectId: projectB,
    });
    const remoteA = makeThread("remote-a", {
      pendingGuestMessageCount: 1,
      environmentId: remoteEnvironmentId,
    });
    const archived = makeThread("archived", {
      hasPendingApprovals: true,
      archivedAt: "2026-01-01T00:00:00.000Z",
    });
    const threads = [localA, localB, remoteA, archived];
    const ids = (scope: HomeNeedsYouScope) =>
      homeNeedsYouThreads(threads, scope, shelves).map((thread) => thread.id);

    expect(ids({ environmentId: null, projectRefs: null })).toEqual([
      "local-a",
      "local-b",
      "remote-a",
    ]);
    expect(ids({ environmentId: localEnvironmentId, projectRefs: null })).toEqual([
      "local-a",
      "local-b",
    ]);
    expect(
      ids({
        environmentId: null,
        projectRefs: [{ environmentId: localEnvironmentId, projectId: projectA }],
      }),
    ).toEqual(["local-a"]);
    expect(
      ids({
        environmentId: null,
        projectRefs: [{ environmentId: remoteEnvironmentId, projectId: projectA }],
      }),
    ).toEqual(["remote-a"]);

    expect(
      homeNeedsYouProjectScopes(
        [
          { key: "a", projectRefs: [{ environmentId: localEnvironmentId, projectId: projectA }] },
          { key: "b", projectRefs: [{ environmentId: localEnvironmentId, projectId: projectB }] },
          {
            key: "remote",
            projectRefs: [{ environmentId: remoteEnvironmentId, projectId: projectA }],
          },
        ],
        [localA],
      ).map((scope) => scope.key),
    ).toEqual(["a"]);
  });

  it("filters delegated children and drops parents with no matching child", () => {
    const children = new Map<string, ReadonlyArray<EnvironmentThreadShell>>([
      [
        "parent-a",
        [makeThread("child-approval", { hasPendingApprovals: true }), makeThread("child-ready")],
      ],
      ["parent-b", [makeThread("child-ready-2")]],
      ["parent-c", [makeThread("child-failed", { runtime: runtimeWithStatus("failed") })]],
    ]);

    const filtered = homeNeedsYouDelegatedChildren(
      children,
      { environmentId: null, projectRefs: null },
      shelves,
    );
    expect([...filtered].map(([key, rows]) => [key, rows.map((row) => row.id)])).toEqual([
      ["parent-a", ["child-approval"]],
      ["parent-c", ["child-failed"]],
    ]);
  });

  const everything = { environmentId: null, projectRefs: null };
  const ids = (threads: ReadonlyArray<EnvironmentThreadShell>, queued: string[] = []) =>
    homeNeedsYouThreads(threads, everything, {
      ...shelves,
      queuedThreadKeys: new Set(queued),
    }).map((thread) => thread.id);

  it("leaves out settled chats unless a message is queued", () => {
    const settled = makeThread("settled", {
      runtime: runtimeWithStatus("failed", "usage_limit"),
      settledOverride: "settled",
    });

    expect(ids([settled])).toEqual([]);
    expect(ids([settled], [scopedThreadKey(localEnvironmentId, settled.id)])).toEqual(["settled"]);
  });

  it("leaves out snoozed chats", () => {
    const snoozed = makeThread("snoozed", {
      runtime: runtimeWithStatus("failed", "usage_limit"),
      snoozedUntil: "2026-07-01T00:00:00.000Z",
      snoozedAt: "2026-06-01T12:00:00.000Z",
    });

    expect(ids([snoozed])).toEqual([]);
  });

  it("opens collapsed folders, Pinned and groups only while filtering", () => {
    const toggles: string[] = [];
    const saved = {
      collapsedKeys: new Set(["project:a", "section:pinned"]),
      toggledGroupKeys: new Set(["group"]),
      toggleFolder: (key: string) => void toggles.push(key),
      toggleGroup: (key: string) => void toggles.push(key),
    };

    const filtering = homeNeedsYouFolds(true, saved);
    expect([...filtering.collapsedKeys]).toEqual([]);
    expect(filtering.toggledGroupKeys).toBeUndefined();
    expect(homeNeedsYouFolds(true, saved).collapsedKeys).toBe(filtering.collapsedKeys);
    // No heading folds anything: a tap would change the saved folds without showing it.
    expect(filtering.toggleFolder).toBeUndefined();
    expect(filtering.toggleGroup).toBeUndefined();
    expect(toggles).toEqual([]);
    expect(homeNeedsYouFolds(false, saved)).toBe(saved);
  });
});
