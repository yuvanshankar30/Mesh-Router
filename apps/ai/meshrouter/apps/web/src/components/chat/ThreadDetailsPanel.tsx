import type { EnvironmentId, ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { EditorId } from "@meshrouter/contracts/editor";
import type { ResolvedKeybindingsConfig } from "@meshrouter/contracts/keybindings";
import type { ProjectScript } from "@meshrouter/contracts/project";

import { scopeProjectRef } from "@meshrouter/client-runtime/environment";
import { threadKey } from "@meshrouter/client-runtime/state/entities";
import { isScratchProject } from "@meshrouter/client-runtime/state/projects";
import type { ThreadOutput } from "@meshrouter/client-runtime/state/thread-panel";
import type { OrchestrationV2PendingBackgroundTask } from "@meshrouter/contracts/orchestrationV2";

import type { ComposerThreadTarget, DraftId } from "../../composerDraftStore";
import { useMeshProjectFileState } from "../../hooks/useMeshProjectFileScripts";
import { type EnvMode, type EnvironmentOption } from "../BranchToolbar.logic";
import { BranchToolbar } from "../BranchToolbar";
import GitActionsControl from "../GitActionsControl";
import ProjectScriptsControl, { type ProjectScriptActionResult } from "../ProjectScriptsControl";
import { T } from "gt-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { ThreadDetailsCard } from "./ThreadDetailsCard";
import { OpenInPicker } from "./OpenInPicker";
import { ThreadDetailsMachineLoad } from "./ThreadDetailsMachineLoad";
import { ThreadPanelBackgroundTasks } from "./ThreadPanelBackgroundTasks";
import { ThreadPanelConnectors } from "./ThreadPanelConnectors";
import {
  ThreadPanelFolders,
  ThreadPanelInstructions,
  ThreadPanelModelRow,
  type ThreadPanelModel,
} from "./ThreadPanelEnvironmentRows";
import { ThreadPanelOutputs } from "./ThreadPanelOutputs";
import { ComposerContextPermissions } from "../ComposerContextPermissions";
import { useRightPanelStore } from "../../rightPanelStore";
import { ThreadRelationshipsPanel } from "./ThreadRelationshipsControl";
import { ThreadRepositorySections } from "./ThreadRepositorySections";
import { ThreadServersPanel } from "./ThreadServersPanel";
import {
  ThreadDetailsContext,
  ThreadDetailsUsage,
  type ThreadDetailsUsageInput,
} from "./ThreadDetailsUsage";
import { ThreadDetailsTasks } from "./ThreadDetailsTasks";
import type { TaskListPlan } from "../../session-logic";
import { ThreadDetailsItemsMenuItems } from "./ThreadDetailsItemsMenu";
import {
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  type ThreadDetailsBlockId,
} from "./threadDetailsItems";
import { ThreadDetailsBlocks } from "./ThreadDetailsBlocks";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useClientSettings } from "../../hooks/useSettings";
import { useProject } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { ThreadDetailsThreadIssueRows } from "./ThreadDetailsIssueRows";
import { ThreadDetailsBranchPrRows, ThreadDetailsThreadPrRows } from "./ThreadDetailsPrRows";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import { SlidersHorizontalIcon } from "lucide-react";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "./threadDetailsPanelStyles";
import { Menu, MenuPopup } from "../ui/menu";

interface ThreadDetailsPanelProps extends Pick<
  ComponentProps<typeof ThreadDetailsCard>,
  "anchor" | "handle"
> {
  forceNewWorktree?: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId;
  worktreePath: string | null;
  isServerThread: boolean;
  draftId?: DraftId;
  composerDraftTarget: ComposerThreadTarget;
  activeProjectName: string | undefined;
  activeProjectScripts: ReadonlyArray<ProjectScript> | undefined;
  preferredScriptId: string | null;
  keybindings: ResolvedKeybindingsConfig;
  availableEditors: ReadonlyArray<EditorId>;
  showOpenInPicker: boolean;
  openInShortcutEnabled: boolean;
  gitCwd: string | null;
  workspaceMutationId: string | null;
  /** Undefined for the moment before the folder's first answer, which draws no Git row. */
  isGitRepo: boolean | undefined;
  /** False when no worktree can come from this folder, so it offers no workspace modes. */
  offersWorkspaceModes: boolean;
  envLocked: boolean;
  machineLocked?: boolean;
  availableEnvironments: readonly EnvironmentOption[];
  autoEnvironmentLabel?: string | undefined;
  onAutoEnvironment?: (() => void) | undefined;
  onEnvironmentChange?: (environmentId: EnvironmentId) => void;
  onEnvModeChange: (mode: EnvMode) => void;
  envMode: EnvMode;
  activeThreadBranchOverride?: string | null;
  onActiveThreadBranchOverrideChange?: (branch: string | null) => void;
  startFromOrigin: boolean;
  onStartFromOriginChange: (startFromOrigin: boolean) => void;
  onCheckoutPullRequestRequest?: (reference: string) => void;
  onComposerFocusRequest: () => void;
  onOpenChanges?: () => void;
  onRunProjectScript: (script: ProjectScript) => void;
  onAddProjectScript: ComponentProps<typeof ProjectScriptsControl>["onAddScript"];
  onUpdateProjectScript: ComponentProps<typeof ProjectScriptsControl>["onUpdateScript"];
  onDeleteProjectScript: (scriptId: string) => Promise<ProjectScriptActionResult>;
  usage: ThreadDetailsUsageInput;
  taskList: TaskListPlan | null;
  /** Null while no provider is known, or when the draft sends to several models. */
  model: ThreadPanelModel | null;
  onOpenModelPicker: (() => void) | undefined;
  permissions: Pick<
    ComponentProps<typeof ComposerContextPermissions>,
    "runtimeMode" | "supportedRuntimeModes" | "instanceId" | "onRuntimeModeChange"
  > | null;
  onOpenOutput: (output: ThreadOutput) => void;
  pendingBackgroundTasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  /** Whether a reply is running, which is what stopping the chat would end first. */
  replyRuns: boolean;
}

const scratchWorkspaceRootAtomFamily = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): string | null | undefined => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    return config == null ? undefined : (config.scratchWorkspaceRoot ?? null);
  }).pipe(Atom.withLabel(`web-scratch-workspace-root:${environmentId}`)),
);

const pathName = (path: string) => path.split(/[/\\]/).findLast((part) => part !== "") ?? path;

export function ThreadDetailsPanel(props: ThreadDetailsPanelProps) {
  const visible = useClientSettings(resolveThreadDetailsVisibility);
  const order = useClientSettings(resolveThreadDetailsOrder);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const meshFile = useMeshProjectFileState(
    props.environmentId,
    props.activeProjectScripts && visible.scripts ? props.gitCwd : null,
  );
  const activeThreadRef = { environmentId: props.environmentId, threadId: props.threadId };
  // The chat view is reused between chats. A section that holds state must not carry it over: an
  // open "Stop all" or "Merge" question would act on the next chat.
  const chatKey = threadKey(activeThreadRef);
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const scratchWorkspaceRoot = useAtomValue(scratchWorkspaceRootAtomFamily(props.environmentId));
  const tracksFolders = (project?.trackedFolders?.length ?? 0) > 0;
  // A worktree thread reaches tracked repositories only through its own task folder.
  const taskFolderQuery = useEnvironmentQuery(
    // Asked whatever the project tracks now: a thread keeps its task folder when that changes.
    props.isServerThread && props.worktreePath !== null
      ? filesystemEnvironment.taskFolder({
          environmentId: props.environmentId,
          input: { worktreePath: props.worktreePath },
        })
      : null,
  );
  const taskFolder = taskFolderQuery.data?.taskFolder ?? null;
  // A task folder's plain project directory can sit inside someone else's repository.
  const folderIsRepo = props.isGitRepo === true && taskFolder?.projectIsWorktree !== false;
  // A No project thread's folder sits inside the shared scratch root, so it must never get git.
  // Until the config and project load, a No project thread looks like any other folder.
  const offersGit =
    props.gitCwd !== null &&
    scratchWorkspaceRoot !== undefined &&
    project !== null &&
    !isScratchProject(project, scratchWorkspaceRoot);
  // A worktree thread works in its task folder's repositories, others in the tracked folders.
  const otherFolders =
    taskFolder !== null
      ? taskFolder.repositories.map((repository) => ({
          name: repository.name,
          path: repository.worktreePath ?? repository.repositoryPath,
        }))
      : props.worktreePath === null
        ? (project?.trackedFolders ?? [])
        : [];
  // Until its new worktree exists, `gitCwd` is the project's checkout, whose changes it won't get.
  const awaitsNewWorktree =
    props.offersWorkspaceModes &&
    (props.forceNewWorktree || (props.envMode === "worktree" && props.worktreePath === null));
  const showChanges = visible.changes && !awaitsNewWorktree;
  const branchToolbarProps = {
    showGitControls: folderIsRepo,
    environmentId: props.environmentId,
    threadId: props.threadId,
    projectId: props.projectId,
    worktreePath: props.worktreePath,
    isServerThread: props.isServerThread,
    ...(props.draftId ? { draftId: props.draftId } : {}),
    onEnvModeChange: props.onEnvModeChange,
    startFromOrigin: props.startFromOrigin,
    onStartFromOriginChange: props.onStartFromOriginChange,
    envMode: props.envMode,
    ...(props.activeThreadBranchOverride !== undefined
      ? { activeThreadBranchOverride: props.activeThreadBranchOverride }
      : {}),
    ...(props.onActiveThreadBranchOverrideChange
      ? { onActiveThreadBranchOverrideChange: props.onActiveThreadBranchOverrideChange }
      : {}),
    envLocked: props.envLocked,
    machineLocked: props.machineLocked ?? props.envLocked,
    forceNewWorktree: props.forceNewWorktree ?? false,
    onComposerFocusRequest: props.onComposerFocusRequest,
    ...(props.onCheckoutPullRequestRequest
      ? { onCheckoutPullRequestRequest: props.onCheckoutPullRequestRequest }
      : {}),
  };

  // Section flags follow the rows that will render, so no empty section steals the divider rule.
  const show = {
    environment: visible.environment,
    workspace: visible.workspace,
    openIn: visible.openIn && props.showOpenInPicker,
    scripts: visible.scripts && props.activeProjectScripts !== undefined,
    branch: offersGit && folderIsRepo && visible.branch,
    // A plain folder that tracks repositories is not asked to become one itself.
    git:
      offersGit &&
      props.isGitRepo !== undefined &&
      props.activeProjectName !== undefined &&
      (folderIsRepo || (!tracksFolders && taskFolder === null)) &&
      (visible.gitActions || (showChanges && folderIsRepo)),
    // Also for a project that tracks nothing: a thread can change a submodule.
    repositories: offersGit && visible.repositories,
  };
  const runContextProps = {
    layout: "panel",
    availableEnvironments: props.availableEnvironments,
    ...(props.onEnvironmentChange ? { onEnvironmentChange: props.onEnvironmentChange } : {}),
    autoEnvironmentLabel: props.autoEnvironmentLabel,
    onAutoEnvironment: props.onAutoEnvironment,
    ...branchToolbarProps,
    // Workspace modes follow the composer's rule, not this folder's own status.
    showGitControls: props.offersWorkspaceModes,
  } satisfies ComponentProps<typeof BranchToolbar>;
  const blocks: Record<ThreadDetailsBlockId, ReactNode> = {
    environment: show.environment ? (
      <BranchToolbar
        {...runContextProps}
        panelSection="machine"
        badgeWorkspaceMode={!show.workspace}
      />
    ) : null,
    workspace: show.workspace ? (
      <BranchToolbar
        {...runContextProps}
        panelSection="workspace"
        machineRowHidden={!show.environment}
      />
    ) : null,
    openIn: show.openIn ? (
      <OpenInPicker
        openFavoriteEditorShortcutLabel={shortcutLabelForCommand(
          props.keybindings,
          "editor.openFavorite",
        )}
        environmentId={props.environmentId}
        availableEditors={props.availableEditors}
        openInCwd={props.gitCwd}
        enableShortcut={props.openInShortcutEnabled}
        displayMode="panel"
      />
    ) : null,
    scripts:
      show.scripts && props.activeProjectScripts ? (
        <ProjectScriptsControl
          key={`${chatKey}:scripts`}
          environmentId={props.environmentId}
          displayMode="panel"
          scripts={props.activeProjectScripts}
          fileScripts={meshFile.scripts}
          onActionsMenuOpen={meshFile.refresh}
          preferredScriptId={props.preferredScriptId}
          onRunScript={props.onRunProjectScript}
          onAddScript={props.onAddProjectScript}
          onUpdateScript={props.onUpdateProjectScript}
          onDeleteScript={props.onDeleteProjectScript}
        />
      ) : null,
    folders:
      visible.folders && props.gitCwd !== null ? (
        <ThreadPanelFolders
          folders={[
            { name: project?.title ?? pathName(props.gitCwd), path: props.gitCwd },
            ...otherFolders.filter((folder) => folder.path !== props.gitCwd),
          ]}
          onOpen={() => useRightPanelStore.getState().open(activeThreadRef, "files")}
        />
      ) : null,
    branch: show.branch ? (
      <BranchToolbar layout="panel" panelSection="branch" {...branchToolbarProps} />
    ) : null,
    instructions:
      visible.instructions && props.gitCwd !== null ? (
        <ThreadPanelInstructions
          environmentId={props.environmentId}
          cwd={props.gitCwd}
          onOpen={(path) => useRightPanelStore.getState().openFile(activeThreadRef, path)}
        />
      ) : null,
    model:
      visible.model && props.model ? (
        <ThreadPanelModelRow model={props.model} onOpenPicker={props.onOpenModelPicker} />
      ) : null,
    permissions:
      visible.permissions && props.permissions ? (
        <ComposerContextPermissions
          {...props.permissions}
          environmentId={props.environmentId}
          cwd={props.gitCwd}
          displayMode="panel"
        />
      ) : null,
    connectors: visible.connectors ? (
      <ThreadPanelConnectors
        key={chatKey}
        environmentId={props.environmentId}
        // The server does not know an unsent chat yet, so it lists what a new one would get.
        threadId={props.draftId ? undefined : props.threadId}
        projectId={props.projectId}
        providerInstanceId={props.usage.providerInstanceId}
      />
    ) : null,
    outputs:
      !props.draftId && visible.outputs ? (
        <ThreadPanelOutputs key={chatKey} threadRef={activeThreadRef} onOpen={props.onOpenOutput} />
      ) : null,
    pullRequests: visible.pullRequests ? (
      <>
        {offersGit && folderIsRepo && props.gitCwd !== null ? (
          <ThreadDetailsBranchPrRows
            key={chatKey}
            threadRef={activeThreadRef}
            project={project}
            cwd={props.gitCwd}
            worktreePath={props.worktreePath}
            draftId={props.draftId}
            branchOverride={props.activeThreadBranchOverride}
            composerTarget={props.composerDraftTarget}
          />
        ) : (
          <ThreadDetailsThreadPrRows
            key={chatKey}
            threadRef={activeThreadRef}
            project={project}
            composerTarget={props.composerDraftTarget}
          />
        )}
        <ThreadDetailsThreadIssueRows threadRef={activeThreadRef} />
      </>
    ) : null,
    git:
      show.git && props.gitCwd ? (
        <GitActionsControl
          key={`${chatKey}:git`}
          showActions={visible.gitActions}
          showChanges={showChanges}
          gitCwd={props.gitCwd}
          name={props.activeProjectName ?? ""}
          workspaceMutationId={props.workspaceMutationId}
          activeThreadRef={activeThreadRef}
          isRepoBeforeStatus={props.isGitRepo}
          {...(props.draftId ? { draftId: props.draftId } : {})}
          {...(props.onOpenChanges ? { onOpenChanges: props.onOpenChanges } : {})}
        />
      ) : null,
    repositories: show.repositories ? (
      <ThreadRepositorySections
        environmentId={props.environmentId}
        threadId={props.threadId}
        projectId={props.projectId}
        isServerThread={props.isServerThread}
        threadCwd={props.gitCwd}
        taskFolder={taskFolder}
        reachesTracked={props.worktreePath === null ? tracksFolders : taskFolder !== null}
        onTaskFolderChange={taskFolderQuery.refresh}
        explainsEmpty={props.isGitRepo !== undefined && !folderIsRepo}
        showActions={visible.gitActions}
      />
    ) : null,
    servers:
      !props.draftId && visible.servers ? (
        <ThreadServersPanel environmentId={props.environmentId} threadId={props.threadId} />
      ) : null,
    automations:
      !props.draftId && visible.automations ? (
        <ThreadPanelBackgroundTasks
          key={chatKey}
          threadRef={activeThreadRef}
          pendingTasks={props.pendingBackgroundTasks}
          replyRuns={props.replyRuns}
        />
      ) : null,
    relationships:
      !props.draftId && (visible.lineage || visible.sideChats) ? (
        <ThreadRelationshipsPanel
          environmentId={props.environmentId}
          threadId={props.threadId}
          showLineage={visible.lineage}
          showSideChats={visible.sideChats}
          showAgents={!visible.automations}
        />
      ) : null,
    tasks: visible.tasks && props.taskList ? <ThreadDetailsTasks plan={props.taskList} /> : null,
    usage: visible.usage ? (
      <ThreadDetailsUsage {...props.usage} environmentId={props.environmentId} cwd={props.gitCwd} />
    ) : null,
    context:
      visible.context && props.usage.contextWindow ? (
        <ThreadDetailsContext usage={props.usage.contextWindow} />
      ) : null,
    machineLoad: visible.machineLoad ? (
      <ThreadDetailsMachineLoad environmentId={props.environmentId} />
    ) : null,
  };

  return (
    <ThreadDetailsCard
      threadRef={{ environmentId: props.environmentId, threadId: props.threadId }}
      anchor={props.anchor}
      handle={props.handle}
      onContextMenu={(event) => {
        // Popups the card opens bubble here through React; they, fields, links, and selected text
        // keep their own menus.
        const target = event.target;
        const selection = event.currentTarget.ownerDocument.getSelection();
        if (
          !(target instanceof Element) ||
          !event.currentTarget.contains(target) ||
          target.closest("input, textarea, [contenteditable], a[href]") ||
          (selection &&
            !selection.isCollapsed &&
            (event.currentTarget.contains(selection.anchorNode) ||
              event.currentTarget.contains(selection.focusNode)))
        )
          return;
        event.preventDefault();
        setMenuPosition({ x: event.clientX, y: event.clientY });
      }}
    >
      <>
        <div className="group/details-items">
          <ThreadDetailsBlocks order={order} blocks={blocks} />

          {/* Shown only when no section above has content, so an emptied card can be refilled.
              `:not(:empty)` instead of `>*` makes WebKit restyle the page for each added icon. */}
          <div className="p-2 group-has-[[data-thread-details-block]>*]/details-items:hidden">
            <ThreadDetailsControl
              size="xs"
              variant="ghost"
              part="row"
              panel
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setMenuPosition({ x: rect.left, y: rect.bottom });
              }}
            >
              <SlidersHorizontalIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
              <span className={cn("ml-0.5", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                <T>Choose what to show</T>
              </span>
            </ThreadDetailsControl>
          </div>
        </div>

        <Menu open={menuPosition !== null} onOpenChange={(open) => !open && setMenuPosition(null)}>
          <MenuPopup
            anchor={
              menuPosition
                ? {
                    getBoundingClientRect: () => new DOMRect(menuPosition.x, menuPosition.y, 0, 0),
                  }
                : undefined
            }
            align="start"
            side="bottom"
          >
            <ThreadDetailsItemsMenuItems />
          </MenuPopup>
        </Menu>
      </>
    </ThreadDetailsCard>
  );
}
