import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { WorkspaceEnvironment, WorkspaceState } from "../../state/workspaceModel";
import { deriveHomeEmptyState, derivePhoneHomeEmptyState } from "./home-empty-state";

function connectingEnvironment(
  connectionState: "connecting" | "reconnecting",
  connectionError: string | null,
): WorkspaceEnvironment {
  return {
    environmentId: EnvironmentId.make("environment-1"),
    environmentLabel: "corex",
    displayUrl: "",
    isRelayManaged: false,
    isEnabled: true,
    isPinned: false,
    connectionState,
    connectionError,
    connectionErrorTraceId: null,
  };
}

function workspaceState(overrides: Partial<WorkspaceState> = {}): WorkspaceState {
  return {
    isLoadingConnections: false,
    hasConnections: true,
    hasLoadedShellSnapshot: true,
    hasPendingShellSnapshot: false,
    hasSyncingConnectedEnvironment: false,
    hasReadyEnvironment: true,
    hasConnectingEnvironment: false,
    connectingEnvironments: [],
    connectionState: "connected",
    connectionError: null,
    shellSnapshotError: null,
    networkStatus: "online",
    ...overrides,
  };
}

const RETAINED_FAILURE = "Environment did not respond before the connection timeout.";
const reconnecting = connectingEnvironment("reconnecting", RETAINED_FAILURE);

describe("home empty state", () => {
  it.each([
    [
      "waits for a connected environment's first shell snapshot",
      workspaceState({
        hasLoadedShellSnapshot: false,
        hasPendingShellSnapshot: true,
        hasSyncingConnectedEnvironment: true,
      }),
      0,
      { title: "Loading threads", loading: true, showsAddEnvironment: false },
    ],
    [
      "does not wait on retries while the device is offline",
      workspaceState({
        hasPendingShellSnapshot: true,
        hasReadyEnvironment: false,
        hasConnectingEnvironment: true,
        connectingEnvironments: [reconnecting],
        connectionState: "offline",
        networkStatus: "offline",
      }),
      1,
      { title: "No threads yet", loading: false, showsAddEnvironment: true },
    ],
  ] as const)("%s", (_name, state, projectCount, expected) => {
    const { title, loading, showsAddEnvironment } = deriveHomeEmptyState(state, projectCount);
    expect({ title, loading, showsAddEnvironment }).toEqual(expected);
  });
});

describe("phone home empty state", () => {
  it("asks for a computer first", () => {
    const state = workspaceState({
      hasConnections: false,
      hasLoadedShellSnapshot: false,
      hasReadyEnvironment: false,
    });
    expect(derivePhoneHomeEmptyState(state, 0, true)).toMatchObject({
      title: "No computers yet",
      showsAddEnvironment: true,
    });
  });

  it("points at the start field once a computer has no chats, online or not", () => {
    const started = {
      title: "No chats yet",
      detail: "Start a session below.",
      loading: false,
      showsAddEnvironment: false,
    };
    expect(derivePhoneHomeEmptyState(workspaceState(), 1, true)).toEqual(started);
    expect(
      derivePhoneHomeEmptyState(
        workspaceState({ connectionState: "offline", hasReadyEnvironment: false }),
        1,
        true,
      ),
    ).toEqual(started);
    expect(derivePhoneHomeEmptyState(workspaceState(), 1, false).detail).not.toContain("below");
  });

  it("keeps the words for a first load and for a computer that never answered", () => {
    const loading = workspaceState({
      hasLoadedShellSnapshot: false,
      hasPendingShellSnapshot: true,
      hasSyncingConnectedEnvironment: true,
    });
    expect(derivePhoneHomeEmptyState(loading, 0, true).loading).toBe(true);
    const unreachable = workspaceState({
      hasLoadedShellSnapshot: false,
      hasReadyEnvironment: false,
      connectionState: "error",
      connectionError: RETAINED_FAILURE,
    });
    expect(derivePhoneHomeEmptyState(unreachable, 1, true)).toEqual(
      deriveHomeEmptyState(unreachable, 1),
    );
  });
});
