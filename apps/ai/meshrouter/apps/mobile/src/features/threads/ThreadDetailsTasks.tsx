import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { jobOutcomeCounts, rowThreadId } from "@meshrouter/client-runtime/state/job-tree";
import { presentPendingBackgroundWork } from "@meshrouter/client-runtime/state/thread-execution";
import type { ThreadSubagentOverviewRow } from "@meshrouter/client-runtime/state/thread-subagents";
import { commandDisplayText } from "@meshrouter/client-runtime/work-log/command-label";
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { ScheduledTask } from "@meshrouter/contracts/scheduledTask";
import {
  isPullRequestWatchTask,
  pullRequestWatchTaskId,
} from "@meshrouter/shared/orchestrationV2PendingBackgroundWork";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactElement } from "react";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useReconciledThreadPullRequests } from "../../state/pull-request-observations";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { useThreadSelection } from "../../state/use-thread-selection";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { formatNextScheduledTaskRun } from "../settings/scheduledTaskPresentation";
import { pushSettingsPage } from "../settings/settings-navigation";
import { useSubagentElapsed, useThreadJob } from "./ThreadAgentsSheet";
import { resolveSubagentRowPresentation } from "./threadAgentsPresentation";
import {
  DetailIconButton,
  DetailRow,
  DetailSection,
  DetailSectionAction,
  DetailText,
} from "./ThreadDetailsRow";
import { useLinkedPullRequestActions } from "./useLinkedPullRequestActions";
import { useSubagentStop } from "./useSubagentStop";
import { useVisibleSecondClock } from "./use-visible-second-clock";

const TASKS_SHOWN = 5;

type Target = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/** Everything still running for this chat, and how many of its agents have ended. */
export function ThreadDetailsTasks({ target }: { readonly target: Target }) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const {
    selectedThread: thread,
    selectedThreadProject: project,
    selectedEnvironmentRuntime: runtime,
  } = useThreadSelection();
  const pendingTasks = thread?.pendingBackgroundTasks ?? [];
  const byTask = new Map(pendingTasks.map((task) => [task.taskId, task]));
  const items = presentPendingBackgroundWork(pendingTasks, m)?.items ?? [];
  const commands = items.filter(
    (item) =>
      item.kind !== "subagent" &&
      !isPullRequestWatchTask(item) &&
      byTask.get(item.taskId)?.endedSubagent !== true,
  );
  const { overview, job, jobRows, jobStop } = useThreadJob(target, {
    stopsChat: commands.length > 0,
  });
  const structure = useQuietThreadStructure(target);
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: target.environmentId, input: {} }),
  );
  const links = useReconciledThreadPullRequests(target.environmentId, thread?.pullRequests ?? []);
  const prActions = useLinkedPullRequestActions({ thread, project, runtime });
  const [showAll, setShowAll] = useState(false);

  const openAgents = () => navigation.dispatch(StackActions.replace("ThreadAgents", target));
  const openWork = () => navigation.dispatch(StackActions.replace("ThreadBackgroundWork", target));

  const listed = new Set<ThreadId | null>(jobRows.map(rowThreadId));
  for (const row of jobRows) {
    const group = row.workflowGroup;
    if (group === null) continue;
    for (const member of [
      ...group.phases.flatMap((phase) => phase.members),
      ...group.unphasedMembers,
    ])
      listed.add(member.childThreadId as ThreadId | null);
  }
  const activeRows = overview.rows.filter((row) => row.active);
  // Helpers the list above doesn't hold, such as those on a linked computer.
  const otherNodes = job.nodes.filter(
    (node) => (node.state === "running" || node.state === "waiting") && !listed.has(node.thread.id),
  );

  const byWatch = new Map(links.map((link) => [pullRequestWatchTaskId(link), link]));
  const watches = items.filter(isPullRequestWatchTask);
  const scheduled = (tasksQuery.data?.tasks ?? []).filter(
    (task) => task.threadId === target.threadId && task.enabled,
  );
  const { finished, stopped, failed } = jobOutcomeCounts(job.nodes, jobRows);

  const rows: ReactElement[] = [
    ...activeRows.map((row) => (
      <AgentTaskRow
        key={row.key}
        environmentId={target.environmentId}
        row={row}
        onOpen={openAgents}
      />
    )),
    ...otherNodes.map((node) => (
      <AgentTaskRow
        key={`${node.thread.environmentId}:${node.thread.id}`}
        environmentId={node.thread.environmentId}
        row={{
          key: node.thread.id,
          depth: Math.max(0, node.depth - 1),
          parentThreadId: target.threadId,
          childThreadId: node.thread.id,
          subagent: null,
          rawSubagent: null,
          childShell: node.thread.source,
          workflowGroup: null,
          stopTarget:
            node.thread.source.creationSource === "provider"
              ? null
              : { kind: "thread", input: { threadId: node.thread.id } },
          status: node.state === "done" ? "completed" : node.state,
          active: true,
          subtreeActive: true,
          childCount: 0,
          startedAt: node.thread.source.activityRunStartedAt ?? null,
          completedAt: null,
          updatedAt: node.thread.source.updatedAt,
          sortTimeMs: 0,
        }}
        onOpen={openAgents}
      />
    )),
    ...commands.map((item) => {
      const pending = byTask.get(item.taskId);
      const itemKey = pending?.nativeItemId ?? item.taskId;
      const turnItem = structure?.projection.turnItems.findLast((candidate) =>
        pending?.itemId === undefined
          ? candidate.id === itemKey || candidate.nativeItemRef?.nativeId === itemKey
          : candidate.id === pending.itemId,
      );
      const command = commandDisplayText(
        pending?.command ?? (turnItem?.type === "command_execution" ? turnItem.input : ""),
      );
      return (
        <DetailRow
          key={item.taskId}
          icon={item.needsUserAction ? "user.exclamation" : "terminal"}
          label={pending?.description || command || item.label}
          detail={
            turnItem?.startedAt ? (
              <Elapsed
                timing={{ status: "running", startedAt: turnItem.startedAt, completedAt: null }}
              />
            ) : undefined
          }
          onPress={openWork}
        />
      );
    }),
    ...watches.map((item) => {
      const link = byWatch.get(item.taskId);
      const canStop =
        link !== undefined && prActions.menuActions(link).some((action) => action.id === "watch");
      return (
        <DetailRow
          key={item.taskId}
          icon={PullRequestGlyph.pullRequest}
          label={link?.snapshot?.title ?? item.label}
          onPress={openWork}
          trailing={
            canStop ? (
              <DetailIconButton
                icon="stop.fill"
                accessibilityLabel={gt`Stop watching`}
                onPress={() => prActions.onMenuAction(link, "watch")}
              />
            ) : undefined
          }
        />
      );
    }),
    ...scheduled.map((task) => (
      <ScheduledTaskRow key={task.id} environmentId={target.environmentId} task={task} />
    )),
  ];

  if (rows.length === 0 && finished + stopped + failed === 0) return null;
  const showStopped = finished > 0 && stopped > 0;
  const showFailed = failed > 0 && (finished > 0 || stopped > 0);

  return (
    <DetailSection
      title={gt`Background tasks`}
      trailing={
        jobStop ? (
          <DetailSectionAction
            label={gt`Stop all`}
            loading={jobStop.stopping}
            onPress={jobStop.onPress}
          />
        ) : undefined
      }
    >
      {showAll ? rows : rows.slice(0, TASKS_SHOWN)}
      {rows.length > TASKS_SHOWN ? (
        <DetailRow
          key="more"
          icon={showAll ? "chevron.up" : "chevron.down"}
          label={showAll ? gt`Show less` : gt`Show more`}
          onPress={() => setShowAll(!showAll)}
        />
      ) : null}
      {finished + stopped + failed > 0 ? (
        <DetailRow
          key="ended"
          icon="checkmark.circle"
          label={
            finished > 0
              ? gt`${{ count: finished }} done`
              : stopped > 0
                ? gt`${{ count: stopped }} stopped`
                : gt`${{ count: failed }} failed`
          }
          detail={
            showStopped || showFailed ? (
              <View className="flex-row items-center gap-1.5">
                {showStopped ? <DetailText>{gt`${{ count: stopped }} stopped`}</DetailText> : null}
                {showFailed ? (
                  <DetailText danger>{gt`${{ count: failed }} failed`}</DetailText>
                ) : null}
              </View>
            ) : undefined
          }
          onPress={openAgents}
        />
      ) : null}
    </DetailSection>
  );
}

function Elapsed({ timing }: { readonly timing: Parameters<typeof useSubagentElapsed>[0] }) {
  const elapsed = useSubagentElapsed(timing, true);
  return elapsed ? <DetailText>{elapsed}</DetailText> : null;
}

function AgentTaskRow(props: {
  readonly environmentId: EnvironmentId;
  readonly row: ThreadSubagentOverviewRow;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { row } = props;
  const stop = useSubagentStop({
    environmentId: props.environmentId,
    subagent: row.rawSubagent ?? row.subagent,
    childThreadId: row.childThreadId,
    childShell: row.childShell,
    active: row.active,
    stopTarget: row.stopTarget,
  });
  const title =
    row.subagent?.workflow?.name ??
    (row.subagent !== null
      ? resolveSubagentRowPresentation(row.subagent, false, m).title
      : row.childShell?.title.trim() || gt`Subagent`);
  return (
    <DetailRow
      icon={row.workflowGroup === null ? "person.2" : "flowchart"}
      label={title}
      indent={Math.min(row.depth, 3) * 20}
      detail={<Elapsed timing={row} />}
      onPress={props.onOpen}
      trailing={
        stop ? (
          <DetailIconButton
            icon="stop.fill"
            accessibilityLabel={stop.accessibilityLabel}
            disabled={stop.disabled}
            onPress={stop.onPress}
          />
        ) : undefined
      }
    />
  );
}

function ScheduledTaskRow(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { task } = props;
  const now = useVisibleSecondClock(true, (nowMs) => Math.floor(nowMs / 60_000) * 60_000);
  const canPause = useAtomValue(
    serverEnvironment.setScheduledTaskEnabled.permissionAtom(props.environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "chat details scheduled task pause",
  });
  const pause = () =>
    Dialog.confirm({
      title: gt`Pause scheduled task?`,
      message: task.title,
      confirmText: gt`Pause`,
      onConfirm: () =>
        void setEnabled({
          environmentId: props.environmentId,
          input: { id: task.id, enabled: false },
        }),
    });
  return (
    <DetailRow
      icon="clock"
      label={task.title}
      detail={task.nextRunAt ? formatNextScheduledTaskRun(task.nextRunAt, now, m) : undefined}
      onPress={() => pushSettingsPage(navigation, "SettingsScheduledTasks")}
      trailing={
        canPause ? (
          <DetailIconButton
            icon="pause.fill"
            accessibilityLabel={gt`Pause ${{ title: task.title }}`}
            onPress={pause}
          />
        ) : undefined
      }
    />
  );
}
