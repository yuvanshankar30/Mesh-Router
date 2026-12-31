import { presentThreadShell } from "@meshrouter/client-runtime/state/models";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import type { SyntheticEvent } from "react";

import { SidebarThreadRow } from "../../components/sidebar/SidebarThreadRow";
import type { SidebarRowLayout } from "../../components/sidebar/sidebarRowLayout";
import { useClientSettings } from "../../hooks/useSettings";
import { useUiStateStore } from "../../uiStateStore";
import { useOfflineRows, type OfflineRow } from "./store";

const noop = () => {};
const block = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/** A row's view of a saved session. A running run is what makes a row show its connection. */
function savedThread(row: OfflineRow) {
  const environmentId = EnvironmentId.make(row.environmentId ?? `saved-${row.computer}`);
  const id = ThreadId.make(row.sessionId);
  const providerInstanceId = ProviderInstanceId.make(`saved-${row.provider || "unknown"}`);
  const createdAt = DateTime.makeUnsafe(row.createdAt);
  const updatedAt = DateTime.makeUnsafe(row.updatedAt);
  return {
    ...presentThreadShell(environmentId, {
      id,
      projectId: ProjectId.make("saved"),
      title: row.title,
      providerInstanceId,
      modelSelection: { instanceId: providerInstanceId, model: "saved" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      latestRunId: RunId.make("saved"),
      activeRunId: RunId.make("saved"),
      status: "running",
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: updatedAt,
      hasActionableProposedPlan: false,
      itemCount: 0,
      visibleItemCount: 0,
      createdAt,
      updatedAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      deletedAt: null,
    }),
    connectionPhase: "offline" as const,
  };
}

/** Sessions of offline computers, drawn by the sidebar's own row. They cannot be opened. */
export function SavedSessionRows({ layout }: { readonly layout: SidebarRowLayout }) {
  const rows = useOfflineRows((state) => state.rows);
  const excluded = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const shown = rows.filter((row) => !excluded.some((id) => id === row.environmentId));
  if (shown.length === 0) return null;
  return (
    <ul
      role="presentation"
      className="flex flex-col gap-px"
      data-testid="sidebar-saved-sessions"
      onClickCapture={block}
      onContextMenuCapture={block}
      onDoubleClickCapture={block}
      onKeyDownCapture={(event) => {
        if (event.key !== "Tab") block(event);
      }}
    >
      {shown.map((row) => {
        const thread = savedThread(row);
        return (
          <SidebarThreadRow
            key={`${row.computer}_${row.sessionId}`}
            preview
            thread={thread}
            variant="card"
            layout={layout}
            variantAction="settle"
            settlementSupported={false}
            snoozeSupported={false}
            pinningSupported={false}
            multiplePullRequestsSupported={false}
            isPinned={false}
            dropVerb={null}
            dragOverPinned={false}
            sweepAction={null}
            snoozedUntil={null}
            wokeAt={null}
            isActive={false}
            isRouteThread={false}
            readOpensPullRequestsInRightPanel={() => false}
            jumpLabel={null}
            environmentLabel={row.computer}
            environmentMachine={row.computer === "mac" ? "laptop" : "server"}
            project={null}
            projectDisplayName={null}
            providerEntryByInstanceId={
              new Map([
                [
                  thread.providerInstanceId,
                  {
                    instanceId: thread.providerInstanceId,
                    driverKind: ProviderDriverKind.make(row.provider || "unknown"),
                    enabled: true,
                    displayName: row.accountLabel || row.provider,
                    accentColor: undefined,
                    acpRegistryAgentId: undefined,
                    acpRegistryIconUrl: undefined,
                    models: [],
                  },
                ],
              ])
            }
            timestampFormat={timestampFormat}
            onThreadClick={noop}
            onThreadActivate={noop}
            onStartRename={noop}
            onRenameTitleChange={noop}
            onCommitRename={noop}
            onCancelRename={noop}
            isRenaming={false}
            renamingTitle=""
            onContextMenu={noop}
            onSettle={noop}
            onActionSweepStart={noop}
            onUnsettle={noop}
            onSnooze={noop}
            onUnsnooze={noop}
            onUnpin={noop}
            onAcknowledgeWoke={noop}
          />
        );
      })}
    </ul>
  );
}
