import type { EnvironmentThreadShell } from "@meshrouter/client-runtime/state/shell";
import type { ThreadListStatus } from "@meshrouter/client-runtime/state/thread-list";
import { resolveThreadListRowStatus } from "@meshrouter/client-runtime/state/thread-status";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import { canStopThreadFromList, THREAD_ROW_STOP_MESSAGE } from "./threadRowStop";

const STATUSES: ReadonlyArray<ThreadListStatus> = [
  "connecting",
  "reconnecting",
  "offline",
  "approval",
  "input",
  "action",
  "request",
  "preparing",
  "working",
  "waiting",
  "failed",
  "limited",
  "ready",
];

function runtimeWithStatus(status: "running" | "idle") {
  return {
    status,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    lastErrorClass: null,
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
}

describe("canStopThreadFromList", () => {
  const idle = makeThreadShellFixture({ runtime: runtimeWithStatus("idle") });
  const canStop = (overrides: Partial<EnvironmentThreadShell>) => {
    const thread = makeThreadShellFixture({ runtime: runtimeWithStatus("running"), ...overrides });
    return canStopThreadFromList(thread, resolveThreadListRowStatus(thread), true);
  };
  const covered: ReadonlyArray<Partial<EnvironmentThreadShell>> = [
    { blockedOnThreadWait: true },
    { pendingGuestMessageCount: 1 },
    { hasPendingApprovals: true },
  ];

  it("offers Stop for an idle chat only while it is working or preparing", () => {
    expect(STATUSES.filter((status) => canStopThreadFromList(idle, status, true))).toEqual([
      "preparing",
      "working",
    ]);
  });

  it("offers Stop for a running chat that shows a wait or a request", () => {
    expect(covered.map(canStop)).toEqual([true, true, true]);
  });

  it("does not offer Stop when that chat's computer is offline", () => {
    expect(covered.map((thread) => canStop({ ...thread, connectionPhase: "offline" }))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("does not offer Stop for an idle chat with an approval", () => {
    expect(canStop({ hasPendingApprovals: true, runtime: runtimeWithStatus("idle") })).toBe(false);
  });

  it("offers Stop only when the viewer may operate the thread", () => {
    expect(STATUSES.filter((status) => canStopThreadFromList(idle, status, false))).toEqual([]);
  });

  it("says that helpers stop too", () => {
    expect(mSource(THREAD_ROW_STOP_MESSAGE)).toContain("helpers");
  });
});
