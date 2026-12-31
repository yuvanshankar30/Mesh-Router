import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@meshrouter/client-runtime/errors";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { T, useGT, useMessages, Var } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";
import { CalendarClockIcon, PlayIcon, RotateCwIcon, SquareIcon } from "lucide-react";
import { useState } from "react";
import { textDirection } from "~/textDirection";
import { AuthOrchestrationOperateScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import {
  type ScheduledTask,
  reportedScheduledRunStatus,
} from "@meshrouter/contracts/scheduledTask";
import type { TimestampFormat } from "@meshrouter/contracts/settings";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@meshrouter/client-runtime/state/runtime";

import { useNowMinute } from "../../hooks/useNowMinute";
import { formatTimeLeft } from "./AgentElapsed";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

import { readEnvironmentScope } from "../../state/session";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
  THREAD_DETAILS_PANEL_ROW_META_CLASS,
  THREAD_DETAILS_PANEL_ROW_TEXT_CLASS,
} from "./threadDetailsPanelStyles";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const STATUS_DOT_CLASS: Record<ReturnType<typeof reportedScheduledRunStatus>, string> = {
  never: "bg-muted-foreground/40",
  running: "bg-foreground",
  queued: "bg-amber-500",
  succeeded: "bg-emerald-500",
  failed: "bg-destructive",
};

function taskScheduleLine(
  task: ScheduledTask,
  timestampFormat: TimestampFormat,
  timeZone: string | undefined,
  resolve: MessageResolver,
) {
  return (
    <>
      {scheduleLabel(task.schedule, timestampFormat, timeZone, task.nextRunAt, resolve)}
      {task.blockedByPolicy !== undefined ? (
        ` · ${task.blockedByPolicy}`
      ) : task.enabled && task.nextRunAt !== null ? (
        <>
          {" · "}
          <T>
            next <ScheduledRelativeLabel value={task.nextRunAt} />
          </T>
        </>
      ) : task.enabled ? (
        ""
      ) : (
        <>
          {" · "}
          <T context="automation state">paused</T>
        </>
      )}
    </>
  );
}

/** How many scheduled tasks a chat has, or that they could not be read. */
export function useThreadScheduledTaskCount(environmentId: EnvironmentId, threadId: ThreadId) {
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    useMessages(),
  );
  return {
    count: (query.data?.tasks ?? []).filter((task) => task.threadId === threadId).length,
    failed: query.error !== null,
  };
}

/** The chat's scheduled tasks, as rows of the background tasks list. */
export function ThreadAutomationsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly limit?: number;
}) {
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(props.environmentId),
  );
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
    useMessages(),
  );
  const setTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "thread automation toggle",
  });
  const runTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "thread automation run now",
  });
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const boundTasks = (tasksQuery.data?.tasks ?? []).filter(
    (task) => task.threadId === props.threadId,
  );

  if (tasksQuery.error === null && boundTasks.length === 0) return null;

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  const toggleEnabled = async (task: ScheduledTask, enabled: boolean) => {
    if (
      busyTaskId !== null ||
      !readEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    setBusyTaskId(task.id);
    const result = await setTaskEnabled({
      environmentId: props.environmentId,
      input: { id: task.id, enabled },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt`Could not update automation`, squashAtomCommandFailure(result));
    }
  };

  const runNow = async (task: ScheduledTask) => {
    if (
      busyTaskId !== null ||
      !readEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    setBusyTaskId(task.id);
    const result = await runTaskNow({
      environmentId: props.environmentId,
      input: { id: task.id },
    });
    setBusyTaskId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt`Could not run automation`, squashAtomCommandFailure(result));
    }
  };

  return (
    <>
      {boundTasks.slice(0, props.limit).map((task) => {
        const paused = !task.enabled;
        return (
          <li
            key={task.id}
            className={cn(
              "group relative flex h-8 min-w-0 items-center rounded-lg",
              THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
            )}
          >
            <span className="relative inline-flex size-4 shrink-0 items-center justify-center">
              <CalendarClockIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span
                className={cn(
                  "absolute -right-1 -top-1 size-1.5 rounded-full",
                  STATUS_DOT_CLASS[reportedScheduledRunStatus(task)],
                )}
                aria-hidden
              />
            </span>
            <SharedTooltipTrigger
              render={
                <span
                  className={cn("min-w-0 flex-1", THREAD_DETAILS_PANEL_ROW_TEXT_CLASS)}
                  dir={textDirection(task.title)}
                />
              }
              label={
                <>
                  <p className="font-medium" dir={textDirection(task.title)}>
                    {task.title}
                  </p>
                  <p className="text-muted-foreground">
                    {taskScheduleLine(task, timestampFormat, tasksQuery.data?.timeZone, m)}
                  </p>
                </>
              }
              side="left"
            >
              {task.title}
            </SharedTooltipTrigger>
            <span className="sr-only">
              {taskScheduleLine(task, timestampFormat, tasksQuery.data?.timeZone, m)}
            </span>
            {/* Webhook tasks need a request from their URL. */}
            {task.schedule.type === "webhook" ? null : (
              <SharedTooltipTrigger
                render={
                  <ThreadDetailsControl
                    size="icon-xs"
                    variant="ghost"
                    part="hoverIcon"
                    aria-label={gt`Run ${{ title: task.title }} now`}
                    disabled={
                      !canOperate || busyTaskId !== null || task.lastRunStatus === "running"
                    }
                    onClick={() => void runNow(task)}
                  >
                    <PlayIcon className="size-3.5" />
                  </ThreadDetailsControl>
                }
                label={
                  <>
                    <T>Run now</T>
                  </>
                }
              />
            )}
            <span className={THREAD_DETAILS_PANEL_ROW_META_CLASS}>
              {paused ? (
                <T context="automation state">Paused</T>
              ) : task.blockedByPolicy === undefined && task.nextRunAt !== null ? (
                <NextRunLabel nextRunAt={task.nextRunAt} />
              ) : null}
            </span>
            <SharedTooltipTrigger
              render={
                <ThreadDetailsControl
                  size="icon-xs"
                  variant="ghost"
                  part="icon"
                  aria-label={
                    paused
                      ? gt`Resume ${{ title: task.title }}`
                      : gt`Pause ${{ title: task.title }}`
                  }
                  disabled={!canOperate || busyTaskId !== null}
                  onClick={() => void toggleEnabled(task, paused)}
                >
                  {paused ? (
                    <RotateCwIcon aria-hidden className="size-3.5" />
                  ) : (
                    <SquareIcon aria-hidden className="size-3 fill-current" />
                  )}
                </ThreadDetailsControl>
              }
              label={paused ? <T>Resume</T> : <T>Pause</T>}
            />
          </li>
        );
      })}
      {tasksQuery.error !== null ? (
        <li className="px-2.5 py-1.5 text-2xs text-destructive">
          <T>
            Could not load automations: <Var>{tasksQuery.error}</Var>
          </T>
        </li>
      ) : null}
    </>
  );
}

// Follows the minute tick: the compiler would cache a render-time clock on the timestamp.
function NextRunLabel({ nextRunAt }: { readonly nextRunAt: string }) {
  const m = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  return (
    <T context="time until a scheduled task runs">
      Next <Var>{formatTimeLeft(Date.parse(nextRunAt) - nowMs, m)}</Var>
    </T>
  );
}
