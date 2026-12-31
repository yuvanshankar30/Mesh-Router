import { useAtomValue } from "@effect/atom-react";
import {
  buildJobTree,
  rowTokens,
  type JobNode,
  type JobStopTarget,
} from "@meshrouter/client-runtime/state/job-tree";
import { threadKey } from "@meshrouter/client-runtime/state/entities";
import {
  THREAD_PANEL_ROWS_VISIBLE,
  threadBackgroundWork,
  type ThreadBackgroundRow,
} from "@meshrouter/client-runtime/state/thread-panel";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@meshrouter/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@meshrouter/client-runtime/state/threads";
import { AuthOrchestrationOperateScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ScopedThreadRef } from "@meshrouter/contracts/environment";
import type { OrchestrationV2PendingBackgroundTask } from "@meshrouter/contracts/orchestrationV2";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ActivityIcon,
  BotIcon,
  CircleCheckIcon,
  SquareIcon,
  TerminalIcon,
  WorkflowIcon,
} from "lucide-react";
import { useState } from "react";

import { useOpenThreadFamily } from "~/hooks/useOpenThreadFamily";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { cn } from "~/lib/utils";
import { openSideThread } from "~/lib/sideChatPane";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useQuietThreadProjection,
  useReopenedRemoteTasks,
  useThreadHasSubagents,
} from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadShells, threadEnvironment, threadFamilies } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { AgentElapsed } from "./AgentElapsed";
import { ThreadHoverCardPopup } from "../ThreadHoverCard";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ThreadAutomationsPanel, useThreadScheduledTaskCount } from "./ThreadAutomationsPanel";
import { ThreadDetailsControl, ThreadDetailsMoreButton } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import { SubagentTooltipContent } from "./SubagentTooltipContent";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "./threadDetailsPanelStyles";

const KIND_ICON = {
  agent: BotIcon,
  workflow: WorkflowIcon,
  command: TerminalIcon,
  monitor: ActivityIcon,
  task: ActivityIcon,
} satisfies Record<ThreadBackgroundRow["kind"], unknown>;

/** Everything at work for this chat, what is scheduled for it, and how earlier helpers ended. */
export function ThreadPanelBackgroundTasks({
  threadRef,
  pendingTasks,
  replyRuns,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pendingTasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly replyRuns: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = threadRef;
  useOpenThreadFamily(useThreadHasSubagents(threadRef) ? threadRef : null, true);
  const familyRead = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(environmentId, threadId)),
  );
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const shells = useDescendantSubagentShells(threadRef);
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTaskIds = useReopenedRemoteTasks(threadRef);
  const jobChildren = useAtomValue(environmentThreadShells.jobChildrenAtom);
  const threads = useAtomValue(environmentThreadShells.environmentThreadIndexAtom(environmentId));
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const providers = providersByEnvironment.get(environmentId);
  const providersByInstanceId = new Map(
    (providers ?? []).map((provider) => [provider.instanceId, provider] as const),
  );
  const scheduled = useThreadScheduledTaskCount(environmentId, threadId);
  const canInterrupt = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canStopWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(environmentId),
  );
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflow = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells,
    reopenedRemoteTaskIds,
    isThreadHidden: (id) => hiddenKeys.has(threadKey({ environmentId, threadId: id })),
    childShellsComplete: familyRead === "settled",
    resolve: m,
  });
  const overviewRows = new Map<string, ThreadSubagentOverviewRow>();
  for (const row of overview.rows) overviewRows.set(row.key, row);
  for (const rows of overview.workflowMemberDescendants.values()) {
    for (const row of rows) overviewRows.set(row.key, row);
  }
  const job = buildJobTree(threadRef, jobChildren, threads);
  const jobNodes = new Map(
    job.nodes.map((node) => [`thread:${node.thread.environmentId}:${node.thread.id}`, node]),
  );
  const work = threadBackgroundWork({
    job,
    rows: [...overview.rows, ...[...overview.workflowMemberDescendants.values()].flat()],
    tasks: pendingTasks,
    turnItems: projection?.turnItems ?? [],
    replyRuns,
  });
  const allowed = (target: JobStopTarget) =>
    target.kind === "workflow" ? canStopWorkflow : canInterrupt;
  const stopAll = work.stopAll.targets.filter(allowed);
  const total = work.running.length + scheduled.count;
  const settled = work.finished + work.failed + work.stopped;
  if (total === 0 && settled === 0 && !scheduled.failed) return null;

  const stop = async (key: string, targets: ReadonlyArray<JobStopTarget>) => {
    if (stopping !== null) return;
    setStopping(key);
    // Sent in order, parents first, so a stopped parent starts no new helper.
    const results = await Promise.all(
      targets.map(({ environmentId: targetEnvironmentId, ...target }) =>
        target.kind === "workflow"
          ? stopWorkflow({ environmentId: targetEnvironmentId, input: target.input })
          : interruptTurn({ environmentId: targetEnvironmentId, input: target.input }),
      ),
    ).finally(() => setStopping(null));
    if (results.some((result) => result._tag === "Failure")) {
      toastManager.add({ type: "error", title: gt`Could not stop every task` });
    }
  };

  const visibleRunning = expanded ? work.running : work.running.slice(0, THREAD_PANEL_ROWS_VISIBLE);
  const hidden = total - THREAD_PANEL_ROWS_VISIBLE;
  const { unstoppable } = work.stopAll;
  return (
    <ThreadDetailsSection
      headingId="thread-details-background-heading"
      title={gt`Background tasks`}
      data-thread-automations-panel
      actions={
        stopAll.length > 0 ? (
          <ThreadDetailsControl
            part="headingAction"
            disabled={stopping !== null}
            onClick={() => setConfirming(true)}
          >
            <T context="stops every background task of a chat">Stop all</T>
          </ThreadDetailsControl>
        ) : null
      }
    >
      {/* One box for all of it: a section whose last box is empty hides itself. */}
      <div className="flex flex-col">
        <ul className="m-0 flex list-none flex-col p-0">
          {visibleRunning.map((row) => (
            <BackgroundRow
              key={row.key}
              row={row}
              threadRef={threadRef}
              overviewRow={overviewRows.get(row.key) ?? null}
              jobNode={jobNodes.get(row.key) ?? null}
              providers={providers}
              providersByEnvironment={providersByEnvironment}
              providersByInstanceId={providersByInstanceId}
              stopping={stopping !== null}
              onStop={
                row.stop !== null && allowed(row.stop)
                  ? () => void stop(row.key, row.stop === null ? [] : [row.stop])
                  : undefined
              }
            />
          ))}
          <ThreadAutomationsPanel
            environmentId={environmentId}
            threadId={threadId}
            limit={
              expanded
                ? scheduled.count
                : Math.max(0, THREAD_PANEL_ROWS_VISIBLE - visibleRunning.length)
            }
          />
        </ul>
        {hidden > 0 ? (
          <ThreadDetailsMoreButton
            expanded={expanded}
            remaining={hidden}
            onToggle={() => setExpanded(!expanded)}
          />
        ) : null}
        {settled > 0 ? (
          <ThreadDetailsControl
            aria-description={gt`Open the list of agents`}
            onClick={() => useRightPanelStore.getState().open(threadRef, "subagents")}
          >
            <CircleCheckIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
              {work.finished > 0
                ? gt`${plural(
                    { count: work.finished },
                    {
                      one: part`${{ count: work.finished }} done`,
                      other: part`${{ count: work.finished }} done`,
                    },
                  )}`
                : null}
              {work.stopped > 0 ? (
                <span className={work.finished > 0 ? "ms-1" : undefined}>
                  {gt`${plural(
                    { count: work.stopped },
                    {
                      one: part`${{ count: work.stopped }} stopped`,
                      other: part`${{ count: work.stopped }} stopped`,
                    },
                  )}`}
                </span>
              ) : null}
            </span>
            {work.failed > 0 ? (
              <span className="shrink-0 text-destructive tabular-nums">
                {gt`${plural(
                  { count: work.failed },
                  {
                    one: part`${{ count: work.failed }} failed`,
                    other: part`${{ count: work.failed }} failed`,
                  },
                )}`}
              </span>
            ) : null}
          </ThreadDetailsControl>
        ) : null}
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <T>Stop all background tasks?</T>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>
                  Every agent, workflow and command this chat started stops. Its own reply keeps
                  going, and scheduled tasks stay on.
                </T>
                {unstoppable > 0
                  ? ` ${gt`${plural(
                      { count: unstoppable },
                      {
                        one: part`${{ count: unstoppable }} task can't be stopped from here.`,
                        other: part`${{ count: unstoppable }} tasks can't be stopped from here.`,
                      },
                    )}`}`
                  : null}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" size="sm" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => {
                  setConfirming(false);
                  void stop("all", stopAll);
                }}
              >
                <T context="stops every background task of a chat">Stop all</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </div>
    </ThreadDetailsSection>
  );
}

function BackgroundRow({
  row,
  threadRef,
  overviewRow,
  jobNode,
  providers,
  providersByEnvironment,
  providersByInstanceId,
  stopping,
  onStop,
}: {
  readonly row: ThreadBackgroundRow;
  readonly threadRef: ScopedThreadRef;
  readonly overviewRow: ThreadSubagentOverviewRow | null;
  readonly jobNode: JobNode | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly providersByInstanceId: ReadonlyMap<ServerProvider["instanceId"], ServerProvider>;
  readonly stopping: boolean;
  readonly onStop: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const sideThread = useSideThreadTrigger();
  const Icon = KIND_ICON[row.kind];
  const title =
    row.title ??
    {
      agent: gt`Subagent`,
      workflow: gt`Workflow`,
      command: gt`Background command`,
      monitor: gt({ context: "background work that watches something" })`Monitor`,
      task: gt`Background task`,
    }[row.kind];
  const { thread } = row;
  const content = (
    <>
      <Icon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
      <span className="min-w-0 flex-1 truncate text-left" dir={textDirection(title)}>
        {title}
      </span>
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {row.waiting ? (
          <T context="background work that waits for something">Waiting</T>
        ) : (
          <AgentElapsed
            agent={{ status: "running", startedAt: row.startedAt, completedAt: null }}
          />
        )}
      </span>
    </>
  );
  const primary =
    thread !== null ? (
      <ThreadDetailsControl
        part="primary"
        {...sideThread((intent) =>
          openSideThread({
            threadRef: thread,
            panelRef: threadRef,
            intent,
            navigate: (ref) =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(ref),
              }),
          }),
        )}
      >
        {content}
      </ThreadDetailsControl>
    ) : row.kind === "workflow" ? (
      <ThreadDetailsControl
        part="primary"
        onClick={() => useRightPanelStore.getState().open(threadRef, "subagents")}
      >
        {content}
      </ThreadDetailsControl>
    ) : (
      <div className={cn("flex flex-1 items-center", THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS)}>
        {content}
      </div>
    );
  const subagent = overviewRow?.subagent ?? null;
  const childShell = overviewRow?.childShell ?? null;
  const providerInstanceId =
    subagent?.modelSelection?.instanceId ??
    subagent?.providerInstanceId ??
    childShell?.providerInstanceId;
  const provider =
    providerInstanceId === undefined ? undefined : providersByInstanceId.get(providerInstanceId);
  const jobNodeProviders =
    jobNode === null ? undefined : providersByEnvironment.get(jobNode.thread.environmentId);
  const jobNodeProvider =
    jobNode === null
      ? undefined
      : jobNodeProviders?.find((candidate) => candidate.instanceId === jobNode.providerInstanceId);
  const tooltip =
    overviewRow === null ? (
      jobNode === null ? null : (
        <ThreadHoverCardPopup side="left">
          <SubagentTooltipContent
            title={title}
            model={jobNode.model}
            tokens={jobNode.tokens}
            providerInstanceId={jobNode.providerInstanceId}
            origin={
              jobNode.thread.source.creationSource === "provider" ? "provider_native" : "app_owned"
            }
            modelSelection={jobNode.thread.source.modelSelection}
            provider={jobNodeProvider}
            providers={jobNodeProviders}
            driver={jobNodeProvider?.driver}
            status={jobNode.state === "done" ? "completed" : jobNode.state}
            result={null}
            progress={null}
            childThread={jobNode.thread.source}
          />
        </ThreadHoverCardPopup>
      )
    ) : subagent !== null && providerInstanceId !== undefined ? (
      <ThreadHoverCardPopup side="left">
        <SubagentTooltipContent
          title={title}
          agentType={subagent.agentType}
          model={subagent.model ?? null}
          tokens={rowTokens(overviewRow)}
          toolCalls={subagent.toolCalls}
          providerInstanceId={providerInstanceId}
          origin={subagent.origin}
          modelSelection={subagent.modelSelection}
          provider={provider}
          providers={providers}
          driver={provider?.driver ?? subagent.driver}
          status={overviewRow.status}
          result={subagent.result}
          progress={subagent.progress}
        />
      </ThreadHoverCardPopup>
    ) : (
      <TooltipPopup side="left">
        <span className="block font-medium">{title}</span>
        <span className="block text-muted-foreground">
          {threadRelationshipStatusLabel(overviewRow.status, m)}
        </span>
      </TooltipPopup>
    );
  return (
    <li
      className="group flex items-center rounded-lg pe-2.5 hover:bg-black/[0.035] dark:hover:bg-white/[0.08]"
      style={{ paddingLeft: `${Math.min(row.depth, 3) * 1.25}rem` }}
    >
      {tooltip === null ? (
        primary
      ) : (
        <Tooltip>
          <TooltipTrigger delay={300} render={<div className="flex min-w-0 flex-1" />}>
            {primary}
          </TooltipTrigger>
          {tooltip}
        </Tooltip>
      )}
      {onStop ? (
        <ThreadDetailsControl
          part="icon"
          aria-label={gt`Stop ${{ title }}`}
          disabled={stopping}
          onClick={onStop}
        >
          <SquareIcon aria-hidden className="size-3 fill-current" />
        </ThreadDetailsControl>
      ) : (
        <span aria-hidden className="size-6 shrink-0" />
      )}
    </li>
  );
}
