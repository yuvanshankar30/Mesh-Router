import * as Workspace from "@meshrouter/client-runtime/state/workspace";

import { msg, mSource } from "gt-react-native";
import type { WorkspaceState } from "../../state/workspaceModel";

export type { HomeEmptyState } from "@meshrouter/client-runtime/state/workspace";

export function deriveHomeEmptyState(
  catalogState: WorkspaceState,
  projectCount: number,
  resolve = mSource,
) {
  return Workspace.deriveHomeEmptyState(catalogState, projectCount, resolve);
}

/** The phone's chat list has its title, computers and start field around the text. */
export function derivePhoneHomeEmptyState(
  catalogState: WorkspaceState,
  projectCount: number,
  /** The field under the list that starts a session is on screen. */
  hasStartField: boolean,
  resolve = mSource,
): Workspace.HomeEmptyState {
  const emptyState = deriveHomeEmptyState(catalogState, projectCount, resolve);
  if (emptyState.loading) return emptyState;
  if (!catalogState.hasConnections) {
    return { ...emptyState, title: resolve(msg("No computers yet")) };
  }
  // Without a snapshot or a project, the text already says what is missing.
  if (!catalogState.hasLoadedShellSnapshot || projectCount === 0) return emptyState;
  return {
    title: resolve(msg("No chats yet")),
    detail: hasStartField ? resolve(msg("Start a chat below.")) : emptyState.detail,
    loading: false,
    showsAddEnvironment: false,
  };
}
