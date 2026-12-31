import { useAtomValue } from "@effect/atom-react";
import { textDirection } from "~/textDirection";
import { shownThreadTitle } from "@meshrouter/client-runtime/operations";
import { scopeThreadRef } from "@meshrouter/client-runtime/environment";
import {
  sideThreadComposer,
  sideThreadKindOf,
  type SideThreadOpenIntent,
} from "@meshrouter/client-runtime/side-thread";
import { threadKey } from "@meshrouter/client-runtime/state/entities";
import {
  buildJobLeadRow,
  mergeJobOverviewRows,
  jobOverviewRowRef,
  rowTokenReport,
  type ScopedJobOverviewRow,
  decodeJobAgentTokenState,
  encodeJobAgentTokenState,
  planJobStop,
  resolveJobAgentFacts,
  resumesAfterLimit,
  type JobAgentFacts,
  type JobLeadRow,
} from "@meshrouter/client-runtime/state/job-tree";
import {
  formatSubagentDisplayTitle,
  subagentCardDetail,
  subagentDetailPreview,
  summarizeSubagentStatuses,
} from "@meshrouter/client-runtime/state/subagent-display";
import {
  isTerminalSubagentStatus,
  promptTitle,
  workflowMemberModelSelection,
  type RuntimeSubagent,
} from "@meshrouter/client-runtime/state/subagentRuntime";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@meshrouter/client-runtime/state/thread-subagents";
import { subagentRequest, threadFamilyRead } from "@meshrouter/client-runtime/state/threads";
import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { ScopedThreadRef } from "@meshrouter/contracts/environment";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@meshrouter/contracts/orchestrationV2";
import type { ServerProvider } from "@meshrouter/contracts/server";
import { deriveSubagentElapsedMs } from "@meshrouter/shared/orchestrationTiming";
import { formatTokens } from "@meshrouter/shared/usageFormat";
import { LegendList } from "@legendapp/list/react";
import { useNavigate } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  GitBranchIcon,
  GitForkIcon,
  SquareIcon,
} from "lucide-react";
import { createContext, Fragment, memo, use, useState, type ReactNode } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { requestConfirmDialog } from "~/confirmDialog";
import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import {
  readThreadShell,
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useProjects,
  useQuietJobShell,
  useQuietThreadProjection,
  useQuietThreadShellSelector,
  useReopenedRemoteTasks,
  useServerConfigs,
} from "~/state/entities";
import {
  useEnvironmentConnected,
  useEnvironmentProvidersIgnoringCheckedAt,
} from "~/state/environments";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadShells, threadEnvironment, threadFamilies } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import { ThreadHoverCardPopup } from "../ThreadHoverCard";
import { useOpenThreadFamily } from "~/hooks/useOpenThreadFamily";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed, WorkflowMemberElapsed } from "./AgentElapsed";
import { SubagentTooltipContent } from "./SubagentTooltipContent";
import { phaseElapsed } from "./ThreadLineageWorkflowRow";
import { ThreadRelationshipIcon, threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import { EnvironmentSubagentAvatar } from "./V2LifecycleRow";
import {
  resolvePanelSubagentStopTarget,
  toSubagentElapsedInput,
  type PanelSubagentStopTarget,
} from "./threadSubagentsPanel.logic";

const ROW_CLASS =
  "group/subagent-row relative flex w-full items-center gap-2.5 rounded-md py-1.5 pr-1.5 text-left transition-colors hover:bg-accent/60";
const HOVER_HIDE_CLASS =
  "transition-opacity group-hover/subagent-row:opacity-0 group-has-[[data-subagent-action]:focus-visible]/subagent-row:opacity-0 pointer-coarse:opacity-100!";
const TRIGGER_CLASS =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";
const JOB_STOP_ID = "job";

type JobPanelRow =
  | JobLeadRow
  | {
      readonly kind: "agent";
      readonly key: string;
      readonly depth: number;
      readonly agent: ScopedJobOverviewRow;
    };

interface PanelCtxValue {
  /** The thread this panel is open beside, which can be any agent of the job. */
  readonly threadRef: ScopedThreadRef;
  readonly leadRef: ScopedThreadRef;
  /** The job's lead is elsewhere, so `leadRef` is the open agent. */
  readonly leadUnreachable: boolean;
  readonly leadThread: Pick<
    OrchestrationV2ThreadShell,
    "projectId" | "worktreePath" | "branch"
  > | null;
  readonly leadProject: ReturnType<typeof useProjects>[number] | undefined;
  readonly projectsById: ReadonlyMap<string, ReturnType<typeof useProjects>[number]>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>;
  readonly openSurfaceIds: ReadonlySet<string>;
  readonly workflowMemberDescendants: ReadonlyMap<
    ThreadId,
    ReadonlyArray<ThreadSubagentOverviewRow>
  >;
  readonly stoppingId: string | null;
  readonly expandedWorkflows: ReadonlyMap<string, boolean>;
  readonly openPhases: ReadonlyMap<string, ReadonlyMap<number, boolean>>;
  readonly setWorkflowExpanded: (rowKey: string, expanded: boolean) => void;
  readonly setPhaseOpen: (rowKey: string, phaseIndex: number, open: boolean) => void;
  readonly canOperate: boolean;
  readonly canOperateWorkflow: boolean;
  readonly openSideThread: (threadId: ThreadId, intent: SideThreadOpenIntent) => void;
  readonly openInMain: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly stopTarget: (
    stopKey: string,
    target: PanelSubagentStopTarget,
    environmentId?: EnvironmentId,
  ) => void;
}

const PanelCtx = createContext<PanelCtxValue | null>(null);

function nonEmptyTitle(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function formatCompactPreview(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^Requested model [^;\n]+;\s*the provider reported running [^\n]+?\.(?=\s|$)\s*/i, "")
    // Brackets that are no link are matched and kept whole, up to the last `](` that the same
    // whitespace breaks: retrying from each `[` is quadratic.
    .replace(
      /\[([^\]]+)(?:$|\](?:(\([^)\s]*(?:\)|$))|\((?:[^)\s]*\]\()?)?)/g,
      (match, label: string, destination?: string) => (destination === undefined ? match : label),
    )
    .replace(/[*`#]+/g, "")
    .trim();
  return subagentCardDetail(cleaned.length > 0 ? cleaned : raw);
}

function focusOpenedPanelThread(parentRef: ScopedThreadRef, childThreadId: ThreadId) {
  const kind = sideThreadKindOf(
    readThreadShell(scopeThreadRef(parentRef.environmentId, childThreadId))?.source ?? null,
  );
  requestWorkspaceFocus(
    kind !== null && sideThreadComposer(kind) === "composer"
      ? {
          area: "panel",
          selector: `[data-side-chat-pane="${CSS.escape(childThreadId)}"] [data-workspace-area="composer"] [contenteditable="true"]`,
        }
      : { area: "panel" },
  );
}

function RowActionButton(props: {
  readonly label: string;
  readonly tooltip?: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          data-subagent-action=""
          variant="ghost"
          size="icon-micro"
          aria-label={props.label}
          disabled={props.disabled}
          onClick={(event) => {
            event.stopPropagation();
            props.onClick();
          }}
          className="relative"
        >
          {props.children}
        </Button>
      }
      label={props.tooltip ?? props.label}
    />
  );
}

function SubagentRowTrailing(props: {
  readonly status: ThreadSubagentOverviewRow["status"];
  readonly active: boolean;
  readonly attention?: string | null;
  readonly timing: ReturnType<typeof toSubagentElapsedInput>;
  /** Replaces the elapsed time, for a workflow member whose answer was reused. */
  readonly elapsed?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const failed = props.status === "failed";
  const hasElapsed = deriveSubagentElapsedMs(props.timing, 0) !== null;
  // A queued or idle agent has no run to time; any other one without times is missing them.
  const timeUnknown =
    !hasElapsed && props.timing.status !== "pending" && props.timing.status !== "idle";
  const elapsed =
    props.elapsed ??
    (hasElapsed ? (
      <AgentElapsed agent={props.timing} compact />
    ) : timeUnknown ? (
      gt`Time unknown`
    ) : null);
  return (
    <span
      className={cn(
        "flex items-center gap-1",
        props.attention || props.active
          ? "text-info"
          : failed
            ? "text-destructive"
            : "text-muted-foreground",
      )}
    >
      <span className={props.attention ? "font-medium" : undefined}>
        {props.attention ?? threadRelationshipStatusLabel(props.status, m)}
      </span>
      {elapsed !== null ? (
        <>
          <span aria-hidden>·</span>
          <span className="text-muted-foreground">{elapsed}</span>
        </>
      ) : null}
    </span>
  );
}

function AgentFactsLine(props: {
  readonly facts: Pick<JobAgentFacts, "accountLabel" | "modelLabel">;
  readonly tokens: number | null | undefined;
  /** What the count means: the agent's current context, or everything it used. */
  readonly tokenKind: "context" | "total";
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { accountLabel, modelLabel } = props.facts;
  const count = props.tokens == null ? null : formatTokens(props.tokens, locale);
  const tokens =
    props.tokens === undefined
      ? null
      : count === null
        ? gt`Tokens unknown`
        : props.tokenKind === "context"
          ? gt`${{ count }} tokens in context`
          : gt`${{ count }} tokens`;
  return (
    <span className="block min-w-0 truncate text-2xs text-muted-foreground tabular-nums">
      {[accountLabel ?? gt`Account unknown`, modelLabel ?? gt`Model unknown`, tokens]
        .filter((fact) => fact !== null)
        .join(" · ")}
    </span>
  );
}

/**
 * Subscribes only to this thread's token state so streaming `activityTokensUsed` updates redraw
 * just this row's facts line, never the rest of the list.
 */
function ThreadFactsLine(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly fallbackThread: OrchestrationV2ThreadShell | null;
  readonly facts: JobAgentFacts;
}) {
  const shellRef =
    props.threadId === null ? null : scopeThreadRef(props.environmentId, props.threadId);
  const tokenState = useQuietThreadShellSelector(shellRef, encodeJobAgentTokenState);
  const source = decodeJobAgentTokenState(tokenState, props.fallbackThread);
  const read = useEnvironmentQuery(
    source.kind === "read"
      ? orchestrationEnvironment.threadContextTokens({
          environmentId: props.environmentId,
          input: source.input,
        })
      : null,
  );
  const tokens =
    source.kind === "known"
      ? source.tokens
      : read.isSuccess || read.error !== null
        ? read.data
        : undefined;
  return <AgentFactsLine facts={props.facts} tokens={tokens} tokenKind="context" />;
}

function SubagentRowLayout(props: {
  readonly rowId?: string;
  readonly depth: number;
  readonly rail?: boolean;
  readonly avatar: ReactNode;
  readonly title: string;
  readonly titleBadge?: ReactNode;
  readonly trailing?: ReactNode;
  readonly facts: ReactNode;
  readonly meta?: ReactNode;
  readonly updatedAt?: string | null;
  readonly tooltip?: ReactNode;
  readonly triggerProps?: Record<string, unknown> | null;
  readonly endAccessory?: ReactNode;
  readonly actions?: ReactNode;
}) {
  const clampedDepth = Math.min(props.depth, 3);
  const hasActions = Boolean(props.actions);
  const body = (
    <>
      {props.avatar}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className="min-w-0 truncate text-sm font-medium text-foreground"
            dir={textDirection(props.title)}
          >
            {props.title}
          </span>
          {props.titleBadge}
          {props.trailing ? (
            <span
              className={cn(
                "ml-auto flex shrink-0 items-center gap-1 text-2xs tabular-nums",
                hasActions && HOVER_HIDE_CLASS,
              )}
            >
              {props.trailing}
            </span>
          ) : null}
        </span>
        {props.facts}
        {props.meta || props.updatedAt ? (
          <span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground">
            {props.meta}
            {props.updatedAt ? (
              <span
                className={cn(
                  "ml-auto shrink-0 whitespace-nowrap tabular-nums",
                  hasActions && HOVER_HIDE_CLASS,
                )}
              >
                <RelativeTime timestamp={props.updatedAt} />
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <div
      data-subagent-panel-row={props.rowId}
      className={ROW_CLASS}
      style={{ paddingLeft: `${0.5 + clampedDepth * 1.25}rem` }}
    >
      {props.rail ? (
        <span aria-hidden className="-ml-2 h-7 w-px shrink-0 bg-border/70" />
      ) : clampedDepth > 0 ? (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 h-1/2 w-2 rounded-bl-sm border-b border-l border-border/70"
          style={{ left: `${1.25 + (clampedDepth - 1) * 1.25}rem` }}
        />
      ) : null}
      {props.tooltip ? (
        <Tooltip>
          <TooltipTrigger
            delay={300}
            render={
              props.triggerProps ? (
                <button type="button" {...props.triggerProps} className={TRIGGER_CLASS} />
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-2.5 text-left" />
              )
            }
          >
            {body}
          </TooltipTrigger>
          {props.tooltip}
        </Tooltip>
      ) : props.triggerProps ? (
        <button type="button" {...props.triggerProps} className={TRIGGER_CLASS}>
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2.5 text-left">{body}</div>
      )}
      {props.endAccessory}
      {props.actions ? (
        <span
          className={cn(
            "absolute top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-r-md bg-background py-0.5 pr-0.5 pl-4",
            props.endAccessory ? "right-9" : "right-1",
            "[mask-image:linear-gradient(to_right,transparent,black_1rem)]",
            "pointer-events-none opacity-0 group-hover/subagent-row:pointer-events-auto group-hover/subagent-row:opacity-100",
            "has-[[data-subagent-action]:focus-visible]:pointer-events-auto has-[[data-subagent-action]:focus-visible]:opacity-100",
            // Touch has no hover to reveal these, so they take their own space beside the row.
            "pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:translate-y-0 pointer-coarse:pl-0 pointer-coarse:opacity-100 pointer-coarse:[mask-image:none]",
          )}
        >
          <span aria-hidden className="absolute inset-0 bg-accent/60 pointer-coarse:hidden" />
          {props.actions}
        </span>
      ) : null}
    </div>
  );
}

function CurrentThreadBadge() {
  return (
    <span className="shrink-0 rounded-sm bg-muted px-1 text-2xs text-muted-foreground">
      <T context="badge on the agent whose thread is open">Open now</T>
    </span>
  );
}

const LeadRowItem = memo(function LeadRowItem({ row }: { readonly row: JobLeadRow }) {
  const ctx = use(PanelCtx)!;
  const gt = useGT();
  const m = useMessages();
  const { thread } = row;
  const { environmentId } = ctx.leadRef;
  const current =
    environmentId === ctx.threadRef.environmentId && thread.id === ctx.threadRef.threadId;
  const facts = resolveJobAgentFacts({ subagent: null, thread }, ctx.providers, m);
  return (
    <div role="listitem">
      <SubagentRowLayout
        rowId={thread.id}
        depth={row.depth}
        avatar={
          <EnvironmentSubagentAvatar
            environmentId={environmentId}
            providerInstanceId={thread.providerInstanceId}
            status={row.status}
          />
        }
        title={nonEmptyTitle(shownThreadTitle(thread.title, m)) ?? gt`Untitled chat`}
        titleBadge={
          <>
            <span className="shrink-0 text-2xs text-muted-foreground">
              <T context="the agent that leads a job">Lead</T>
            </span>
            {current ? <CurrentThreadBadge /> : null}
          </>
        }
        trailing={
          <SubagentRowTrailing
            status={row.status}
            active={row.active}
            timing={toSubagentElapsedInput(row)}
          />
        }
        facts={
          <ThreadFactsLine
            environmentId={environmentId}
            threadId={thread.id}
            fallbackThread={thread}
            facts={facts}
          />
        }
        triggerProps={current ? null : { onClick: () => ctx.openInMain(thread.id) }}
        actions={
          row.active && ctx.canOperate ? (
            <RowActionButton
              label={ctx.leadUnreachable ? gt`Stop subagent` : gt`Stop lead`}
              disabled={ctx.stoppingId !== null}
              onClick={() =>
                ctx.stopTarget(row.key, {
                  kind: "thread",
                  input: { threadId: thread.id, stopDelegatedTasks: false },
                })
              }
            >
              <SquareIcon aria-hidden className="size-3 fill-current text-destructive" />
            </RowActionButton>
          ) : null
        }
      />
    </div>
  );
});

function RemoteSubagentRow(props: {
  readonly row: ThreadSubagentOverviewRow;
  readonly depth: number;
  readonly subagent: OrchestrationV2Subagent & {
    readonly remoteChild: NonNullable<OrchestrationV2Subagent["remoteChild"]>;
  };
}) {
  const ctx = use(PanelCtx)!;
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { row, subagent } = props;
  const { remoteChild } = subagent;
  const childRef = scopeThreadRef(remoteChild.environmentId, remoteChild.threadId);
  const childShell = useQuietJobShell(childRef);
  const connected = useEnvironmentConnected(remoteChild.environmentId);
  const titles = useEnvironmentQuery(
    connected && childShell === null
      ? orchestrationEnvironment.threadTitles({
          environmentId: childRef.environmentId,
          input: { threadIds: [childRef.threadId] },
        })
      : null,
  );
  const title = formatSubagentDisplayTitle(
    nonEmptyTitle(childShell?.title) ??
      nonEmptyTitle(titles.data?.[childRef.threadId]) ??
      nonEmptyTitle(subagent.title) ??
      gt`Subagent`,
  );
  const opener = useLinkedThreadOpener(ctx.leadRef, remoteChild, title);
  const current =
    remoteChild.environmentId === ctx.threadRef.environmentId &&
    remoteChild.threadId === ctx.threadRef.threadId;
  const facts = resolveJobAgentFacts(
    { subagent, thread: childShell?.source ?? null },
    ctx.providersByEnvironment.get(remoteChild.environmentId),
    m,
  );
  const preview = formatCompactPreview(subagentDetailPreview(subagent));

  return (
    <div role="listitem">
      <SubagentRowLayout
        rowId={row.key}
        depth={props.depth}
        avatar={
          <EnvironmentSubagentAvatar
            environmentId={ctx.leadRef.environmentId}
            providerInstanceId={subagent.providerInstanceId}
            driver={facts.provider?.driver}
            remote={remoteChild}
            status={row.status}
          />
        }
        title={title}
        titleBadge={
          current ? (
            <CurrentThreadBadge />
          ) : (
            <span className="shrink-0 text-2xs text-muted-foreground">
              <T>
                on <Var>{remoteChild.label}</Var>
              </T>
            </span>
          )
        }
        trailing={
          <SubagentRowTrailing
            status={row.status}
            active={row.active}
            timing={toSubagentElapsedInput(row)}
          />
        }
        facts={
          <ThreadFactsLine
            environmentId={remoteChild.environmentId}
            threadId={remoteChild.threadId}
            fallbackThread={childShell?.source ?? null}
            facts={facts}
          />
        }
        meta={
          preview ? (
            <span
              dir="auto"
              className={cn(
                "min-w-0 flex-1 truncate",
                row.status === "failed" ? "text-destructive/90" : "text-muted-foreground/85",
              )}
            >
              {preview}
            </span>
          ) : null
        }
        updatedAt={!row.active && row.updatedAt ? DateTime.formatIso(row.updatedAt) : null}
        triggerProps={
          !current && opener ? trigger(opener.open, { panel: opener.mode === "linked" }) : null
        }
        tooltip={
          <TooltipPopup side="left">
            <span className="block font-medium">{title}</span>
            <span className="block text-muted-foreground">
              {opener?.mode === "linked"
                ? gt`Read the chat on ${{ label: remoteChild.label }}`
                : gt`Open on ${{ label: remoteChild.label }}`}
            </span>
          </TooltipPopup>
        }
      />
    </div>
  );
}

const SubagentRowItem = memo(function SubagentRowItem(props: {
  readonly row: ThreadSubagentOverviewRow;
  readonly depth: number;
}) {
  const ctx = use(PanelCtx)!;
  const gt = useGT();
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const { row } = props;
  const { subagent, rawSubagent, childShell, childThreadId, workflowGroup, status, active } = row;
  const { depth } = props;
  const workflowExpanded =
    ctx.expandedWorkflows.get(row.key) ?? (workflowGroup !== null && row.subtreeActive);
  const phaseOpen = ctx.openPhases.get(row.key);

  if (subagent?.remoteChild !== undefined) {
    return (
      <RemoteSubagentRow
        row={row}
        depth={depth}
        subagent={{ ...subagent, remoteChild: subagent.remoteChild }}
      />
    );
  }

  const title = formatSubagentDisplayTitle(
    nonEmptyTitle(workflowGroup?.workflow.workflowName) ??
      nonEmptyTitle(childShell?.title) ??
      nonEmptyTitle(subagent?.title) ??
      (subagent && subagent.prompt.trim().length > 0 ? promptTitle(subagent.prompt) : null) ??
      gt`Subagent`,
  );
  const facts = resolveJobAgentFacts({ subagent, thread: childShell }, ctx.providers, m);
  const { provider, providerInstanceId } = facts;
  const driver = provider?.driver ?? subagent?.driver;
  const childProject =
    childShell?.projectId !== undefined ? ctx.projectsById.get(childShell.projectId) : undefined;
  const branchLabel =
    childShell?.branch && childShell.branch !== ctx.leadThread?.branch ? childShell.branch : null;
  const failed = status === "failed";
  const attentionKind = childShell === null ? null : subagentRequest(childShell);
  const attention =
    attentionKind === "approval"
      ? gt`Needs approval`
      : attentionKind === "user_input"
        ? gt`Needs input`
        : null;
  const preview = formatCompactPreview(
    (subagent ? subagentDetailPreview(subagent) : null) ??
      (childShell?.latestVisibleMessage?.role === "assistant"
        ? childShell.latestVisibleMessage.text
        : null),
  );
  const timing = toSubagentElapsedInput(row);
  const current =
    ctx.leadRef.environmentId === ctx.threadRef.environmentId &&
    childThreadId === ctx.threadRef.threadId;
  const hasElapsed = deriveSubagentElapsedMs(timing, 0) !== null;
  // A parked agent is idle but alive; only its label and hover read as waiting.
  const shownStatus = status === "idle" && rawSubagent?.parked === true ? "waiting" : status;
  const stopTarget = resolvePanelSubagentStopTarget({
    subagent: rawSubagent ?? subagent,
    childThreadId,
    childThread: childShell,
    active,
    canOperate: ctx.canOperate,
    canOperateWorkflow: ctx.canOperateWorkflow,
  });
  const stopKey =
    stopTarget?.kind === "workflow"
      ? stopTarget.input.subagentId
      : (childThreadId ?? subagent?.id ?? row.key);
  const openTrigger = (id: ThreadId | null) =>
    id !== null ? trigger((intent) => ctx.openSideThread(id, intent)) : null;
  const openDot = (id: ThreadId | null) =>
    id !== null && ctx.openSurfaceIds.has(`thread:${id}`) ? (
      <span className="size-1.5 shrink-0 rounded-full bg-primary/70" />
    ) : null;

  const renderWorkflowMembers = (members: ReadonlyArray<RuntimeSubagent>) => (
    <div role="list">
      {members.map((member) => {
        const memberThreadId = member.childThreadId as ThreadId | null;
        const memberFailed = member.status === "failed";
        const memberFacts = resolveJobAgentFacts(
          {
            subagent:
              providerInstanceId === undefined ? null : { model: member.model, providerInstanceId },
            thread: null,
          },
          ctx.providers,
          m,
        );
        const detail = subagentCardDetail(
          isTerminalSubagentStatus(member.status)
            ? (member.error ?? member.result ?? member.progress)
            : member.progress,
        );
        const descendants =
          memberThreadId !== null ? (ctx.workflowMemberDescendants.get(memberThreadId) ?? []) : [];
        return (
          <Fragment key={member.id}>
            <div role="listitem">
              <SubagentRowLayout
                depth={depth + 1}
                rail
                avatar={
                  providerInstanceId ? (
                    <EnvironmentSubagentAvatar
                      environmentId={ctx.leadRef.environmentId}
                      providerInstanceId={providerInstanceId}
                      driver={driver}
                      status={member.status}
                    />
                  ) : null
                }
                title={member.title}
                titleBadge={openDot(memberThreadId)}
                trailing={
                  <SubagentRowTrailing
                    status={member.status}
                    active={!isTerminalSubagentStatus(member.status) && member.status !== "idle"}
                    timing={member}
                    elapsed={
                      member.cached ? <WorkflowMemberElapsed member={member} compact /> : undefined
                    }
                  />
                }
                facts={
                  <AgentFactsLine
                    facts={memberFacts}
                    tokens={member.usage?.totalTokens ?? null}
                    tokenKind="total"
                  />
                }
                meta={
                  detail ? (
                    <span
                      dir="auto"
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        memberFailed ? "text-destructive/90" : "text-muted-foreground/85",
                      )}
                    >
                      {detail}
                    </span>
                  ) : null
                }
                triggerProps={openTrigger(memberThreadId)}
                tooltip={
                  providerInstanceId ? (
                    <ThreadHoverCardPopup side="left">
                      <SubagentTooltipContent
                        title={member.title}
                        model={member.model}
                        tokens={member.usage?.totalTokens}
                        toolCalls={member.usage?.toolUses}
                        providerInstanceId={providerInstanceId}
                        origin="provider_native"
                        modelSelection={workflowMemberModelSelection(member, providerInstanceId)}
                        provider={provider}
                        providers={ctx.providers}
                        driver={driver}
                        elapsed={<WorkflowMemberElapsed member={member} />}
                        status={member.status}
                        result={member.result ?? member.error}
                        progress={member.progress}
                      />
                    </ThreadHoverCardPopup>
                  ) : null
                }
              />
            </div>
            {descendants.map((descendant) => (
              <SubagentRowItem
                key={descendant.key}
                row={descendant}
                depth={depth + 1 + descendant.depth}
              />
            ))}
          </Fragment>
        );
      })}
    </div>
  );

  const phases = workflowGroup?.phases.filter((phase) => phase.members.length > 0) ?? [];

  return (
    <div role="listitem">
      <SubagentRowLayout
        rowId={childThreadId ?? row.key}
        depth={depth}
        avatar={
          providerInstanceId ? (
            <EnvironmentSubagentAvatar
              environmentId={ctx.leadRef.environmentId}
              providerInstanceId={providerInstanceId}
              driver={driver}
              status={status}
            />
          ) : (
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted">
              <ThreadRelationshipIcon
                driver={driver}
                provider={provider}
                fallbackIcon={BotIcon}
                status={status}
              />
            </span>
          )
        }
        title={title}
        titleBadge={
          <>
            {current ? <CurrentThreadBadge /> : openDot(childThreadId)}
            {row.childCount > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground">
                <GitForkIcon aria-hidden className="size-3" />
                <span className="tabular-nums">{row.childCount}</span>
              </span>
            ) : null}
          </>
        }
        trailing={
          <SubagentRowTrailing
            status={shownStatus}
            active={active}
            attention={attention}
            timing={timing}
          />
        }
        facts={
          rowTokenReport(row).kind === "total" ? (
            <AgentFactsLine facts={facts} tokens={rowTokenReport(row).tokens} tokenKind="total" />
          ) : (
            <ThreadFactsLine
              environmentId={ctx.leadRef.environmentId}
              threadId={childThreadId}
              fallbackThread={childShell}
              facts={facts}
            />
          )
        }
        meta={
          branchLabel || preview ? (
            <>
              {branchLabel ? (
                <span className="inline-flex min-w-0 max-w-28 shrink-0 items-center gap-0.5 font-mono">
                  <GitBranchIcon aria-hidden className="size-2.5 shrink-0" />
                  <MiddleTruncate value={branchLabel} showTitle={false} />
                </span>
              ) : null}
              {preview ? (
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    failed ? "text-destructive/90" : "text-muted-foreground/85",
                  )}
                >
                  {branchLabel ? `· ${preview}` : preview}
                </span>
              ) : null}
            </>
          ) : null
        }
        updatedAt={!active && row.updatedAt ? DateTime.formatIso(row.updatedAt) : null}
        triggerProps={current ? null : openTrigger(childThreadId)}
        tooltip={
          subagent && providerInstanceId ? (
            <ThreadHoverCardPopup side="left">
              <SubagentTooltipContent
                title={title}
                agentType={subagent.agentType}
                model={subagent.executedModel ?? subagent.model ?? null}
                tokens={workflowGroup?.workflow.usage?.totalTokens ?? subagent.totalTokens}
                toolCalls={workflowGroup?.workflow.usage?.toolUses ?? subagent.toolCalls}
                providerInstanceId={providerInstanceId}
                origin={subagent.origin}
                modelSelection={facts.modelSelection}
                provider={provider}
                providers={ctx.providers}
                driver={driver}
                elapsed={hasElapsed ? <AgentElapsed agent={timing} /> : null}
                status={shownStatus}
                result={subagent.result}
                progress={subagent.progress}
                accountReason={subagent.accountReason}
                parentThread={ctx.leadThread ?? undefined}
                childThread={childShell ?? undefined}
                parentProject={ctx.leadProject}
                childProject={childProject}
              />
            </ThreadHoverCardPopup>
          ) : (
            <TooltipPopup side="left">
              <span className="block font-medium">{title}</span>
              <span className="block text-muted-foreground">
                {attention ?? threadRelationshipStatusLabel(shownStatus, m)}
              </span>
            </TooltipPopup>
          )
        }
        endAccessory={
          workflowGroup !== null ? (
            <Button
              variant="ghost"
              size="icon-micro"
              aria-expanded={workflowExpanded}
              aria-label={
                workflowExpanded ? gt`Collapse ${{ label: title }}` : gt`Expand ${{ label: title }}`
              }
              onClick={(event) => {
                event.stopPropagation();
                ctx.setWorkflowExpanded(row.key, !workflowExpanded);
              }}
            >
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3.5 transition-transform", workflowExpanded && "rotate-180")}
              />
            </Button>
          ) : null
        }
        actions={
          stopTarget !== null || (childThreadId !== null && !current) ? (
            <>
              {stopTarget !== null ? (
                <RowActionButton
                  label={
                    stopTarget.kind === "workflow"
                      ? gt`Stop entire workflow`
                      : gt`Stop subagent ${{ threadTitle: title }}`
                  }
                  tooltip={
                    stopTarget.kind === "workflow" ? (
                      <T>Stop entire workflow</T>
                    ) : (
                      <T>Stop subagent</T>
                    )
                  }
                  disabled={ctx.stoppingId !== null}
                  onClick={() => ctx.stopTarget(stopKey, stopTarget)}
                >
                  {ctx.stoppingId === stopKey ? (
                    <Spinner size="xs" />
                  ) : (
                    <SquareIcon aria-hidden className="size-3 fill-current text-destructive" />
                  )}
                </RowActionButton>
              ) : null}
              {childThreadId !== null && !current ? (
                <RowActionButton
                  label={gt`Open in main view`}
                  onClick={() => ctx.openInMain(childThreadId)}
                >
                  <ArrowUpRightIcon aria-hidden className="size-3.5" />
                </RowActionButton>
              ) : null}
            </>
          ) : null
        }
      />

      {workflowGroup !== null && workflowExpanded && providerInstanceId ? (
        <div className="flex flex-col">
          {phases.map((phase) => {
            const isOpen = phaseOpen?.get(phase.index) ?? phase.state === "running";
            return (
              <div key={phase.index} className="flex flex-col">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => ctx.setPhaseOpen(row.key, phase.index, !isOpen)}
                  style={{ paddingLeft: `${0.5 + Math.min(depth + 1, 3) * 1.25}rem` }}
                  className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-2xs font-medium text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                >
                  <span aria-hidden className="-ml-2 h-5 w-px shrink-0 bg-border/70" />
                  <ChevronDownIcon
                    aria-hidden
                    className={cn("size-3 shrink-0 transition-transform", !isOpen && "-rotate-90")}
                  />
                  <span dir="auto" className="min-w-0 flex-1 truncate">
                    {phase.title}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {phase.settledCount}/{phase.members.length}
                  </span>
                  <span className="shrink-0 tabular-nums empty:hidden">
                    <AgentElapsed agent={phaseElapsed(phase)} compact />
                  </span>
                </button>
                {isOpen ? renderWorkflowMembers(phase.members) : null}
              </div>
            );
          })}
          {workflowGroup.unphasedMembers.length > 0
            ? renderWorkflowMembers(workflowGroup.unphasedMembers)
            : null}
        </div>
      ) : null}
    </div>
  );
});

function ScopedJobAgentRow({
  row,
  depth,
}: {
  readonly row: ScopedJobOverviewRow;
  readonly depth: number;
}) {
  const ctx = use(PanelCtx)!;
  const gt = useGT();
  const m = useMessages();
  const target = jobOverviewRowRef(row)!;
  const current =
    target.environmentId === ctx.threadRef.environmentId &&
    target.threadId === ctx.threadRef.threadId;
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const connected = useEnvironmentConnected(target.environmentId);
  const facts = resolveJobAgentFacts(
    { subagent: row.subagent, thread: row.childShell },
    ctx.providersByEnvironment.get(target.environmentId),
    m,
  );
  return (
    <div role="listitem">
      <SubagentRowLayout
        rowId={row.key}
        depth={depth}
        avatar={
          <EnvironmentSubagentAvatar
            environmentId={target.environmentId}
            providerInstanceId={row.childShell!.providerInstanceId}
            status={row.status}
          />
        }
        title={row.childShell?.title ?? gt`Subagent`}
        titleBadge={current ? <CurrentThreadBadge /> : null}
        trailing={
          <SubagentRowTrailing
            status={row.status}
            active={row.active}
            timing={toSubagentElapsedInput(row)}
          />
        }
        facts={
          <ThreadFactsLine
            environmentId={target.environmentId}
            threadId={target.threadId}
            fallbackThread={row.childShell}
            facts={facts}
          />
        }
        triggerProps={
          current || !connected
            ? null
            : { onClick: () => ctx.openInMain(target.threadId, target.environmentId) }
        }
        actions={
          row.stopTarget?.kind === "thread" && canOperate && connected ? (
            <RowActionButton
              label={gt`Stop subagent`}
              disabled={ctx.stoppingId !== null}
              onClick={() =>
                ctx.stopTarget(
                  row.key,
                  { kind: "thread", input: { threadId: target.threadId } },
                  target.environmentId,
                )
              }
            >
              <SquareIcon aria-hidden className="size-3 fill-current text-destructive" />
            </RowActionButton>
          ) : null
        }
      />
    </div>
  );
}

function JobTokenBudgetControl({
  threadRef,
  budget,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly budget: number | undefined;
}) {
  const gt = useGT();
  const updateMetadata = useAtomCommand(threadEnvironment.updateMetadata);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (draft === null)
    return (
      <Button size="xs" variant="outline" onClick={() => setDraft(budget?.toString() ?? "")}>
        <T>Token budget</T>
        <span>{budget?.toLocaleString() ?? gt`Unlimited`}</span>
      </Button>
    );
  const value = draft.trim() === "" ? null : Number(draft);
  const valid = value === null || (/^\d+$/.test(draft) && Number.isSafeInteger(value) && value > 0);
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid || saving) return;
        setSaving(true);
        const result = await updateMetadata({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, jobTokenBudget: value },
        });
        setSaving(false);
        if (result._tag === "Success") setDraft(null);
      }}
    >
      <Input
        aria-label={gt`Token budget`}
        inputMode="numeric"
        placeholder={gt`Unlimited`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        disabled={saving}
      />
      <Button size="xs" type="submit" disabled={saving || !valid}>
        <T>Save</T>
      </Button>
      <Button
        size="xs"
        type="button"
        variant="ghost"
        disabled={saving}
        onClick={() => setDraft(null)}
      >
        <T>Cancel</T>
      </Button>
    </form>
  );
}

export function ThreadSubagentsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const configs = useServerConfigs();
  if (configs.get(threadRef.environmentId) === undefined) return null;
  return (
    <EnabledThreadSubagentsPanel
      key={`${threadRef.environmentId}:${threadRef.threadId}`}
      threadRef={threadRef}
    />
  );
}

function EnabledThreadSubagentsPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  useOpenThreadFamily(threadRef, true);
  const jobLeadRef = useAtomValue(environmentThreadShells.jobLeadRefAtom(threadRef));
  // A lead on a computer this client cannot reach leaves only the open agent's own helpers.
  const leadConnected = useEnvironmentConnected(jobLeadRef.environmentId);
  const leadUnreachable = jobLeadRef.environmentId !== threadRef.environmentId && !leadConnected;
  const leadRef = leadUnreachable ? threadRef : jobLeadRef;
  const { environmentId, threadId } = leadRef;
  useOpenThreadFamily(leadRef, true);
  const familyReadState = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(environmentId, leadRef.threadId)),
  );
  const projection = useQuietThreadProjection(leadRef)?.projection ?? null;
  const leadShell = useQuietJobShell(leadRef);
  const descendantShells = useDescendantSubagentShells(leadRef);
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const hiddenKeys = useHiddenThreadKeys();
  const allProjects = useProjects();
  const reopenedRemoteTasks = useReopenedRemoteTasks(leadRef);
  const openSurfaces = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces,
  );
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(environmentId),
  );
  const serverConfigs = useServerConfigs();
  const capabilities = serverConfigs.get(environmentId)?.environment.capabilities;
  const serverStopsWholeJob = capabilities?.wholeJobStop === true;
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  // Rows unmount as they scroll out of view, so what the user opened and closed is kept here.
  const [expandedWorkflows, setExpandedWorkflows] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const [openPhases, setOpenPhases] = useState<ReadonlyMap<string, ReadonlyMap<number, boolean>>>(
    () => new Map(),
  );
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);

  const leadThread = projection?.thread ?? leadShell?.source ?? null;
  const job = useAtomValue(environmentThreadShells.jobTreeAtom(leadRef));
  // The budget belongs to the job's lead, whichever of its agents is open.
  const budgetLead = projection?.thread;
  const jobBudgetControl =
    canOperate &&
    canWriteSettings &&
    !leadUnreachable &&
    budgetLead !== undefined &&
    budgetLead.helperJob === undefined &&
    budgetLead.launchedFrom === undefined &&
    budgetLead.delegatedFrom === undefined &&
    budgetLead.lineage.relationshipToParent !== "subagent" &&
    !(budgetLead.lineage.relationshipToParent === "fork" && budgetLead.createdBy === "agent") ? (
      capabilities?.jobTokenBudget === true ? (
        <JobTokenBudgetControl
          key={`${environmentId}:${threadId}`}
          threadRef={leadRef}
          budget={budgetLead.jobTokenBudget}
        />
      ) : (
        <p className="px-1 text-2xs text-muted-foreground">
          <T>This computer runs an older version without token budgets.</T>
        </p>
      )
    ) : null;
  const overview = deriveThreadSubagentsOverview({
    currentThreadId: leadRef.threadId,
    projection,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden: (targetId) => hiddenKeys.has(threadKey({ environmentId, threadId: targetId })),
    childShellsComplete: familyReadState === "settled",
    resolve: m,
  });
  const leadRow = leadShell === null ? null : buildJobLeadRow(leadShell.source);
  const agentDepthOffset = leadRow === null ? 0 : 1;
  const jobRows: ReadonlyArray<JobPanelRow> = [
    ...(leadRow === null ? [] : [leadRow]),
    ...mergeJobOverviewRows(
      job,
      overview.rows,
      [...overview.workflowMemberDescendants.values()].flat(),
    ).map((agent): JobPanelRow => ({
      kind: "agent",
      key: agent.key,
      depth: agent.depth + agentDepthOffset,
      agent,
    })),
  ];
  const jobShells = [
    ...(leadShell === null ? [] : [{ environmentId, shell: leadShell.source }]),
    ...job.nodes.map(({ thread }) => ({
      environmentId: thread.environmentId,
      shell: thread.source,
    })),
  ];
  const nowMs = useNowAfterDeadlines(
    jobShells.flatMap(({ shell }) =>
      shell.usageLimitResetAt == null ? [] : [Date.parse(shell.usageLimitResetAt)],
    ),
  );
  const canStopJob =
    !leadUnreachable &&
    leadRow !== null &&
    (leadRow.active ||
      overview.liveCount > 0 ||
      job.nodes.some((node) => node.state === "running" || node.state === "waiting") ||
      jobShells.some((agent) =>
        resumesAfterLimit(agent.shell, serverConfigs.get(agent.environmentId)?.settings, nowMs),
      ));

  // A workflow starts expanded when it is active as its row first appears, and stays as it is
  // from then on, whether or not its row has been scrolled into view yet.
  const newWorkflowRows = overview.rows.filter(
    (row) => row.workflowGroup !== null && !expandedWorkflows.has(row.key),
  );
  if (newWorkflowRows.length > 0) {
    const next = new Map(expandedWorkflows);
    for (const row of newWorkflowRows) next.set(row.key, row.subtreeActive);
    setExpandedWorkflows(next);
  }

  const projectsById = new Map<string, ReturnType<typeof useProjects>[number]>();
  for (const project of allProjects) {
    if (project.environmentId === environmentId) projectsById.set(project.id, project);
  }
  const providers = providersByEnvironment.get(environmentId);
  const openInMain = (targetThreadId: ThreadId, targetEnvironmentId = environmentId) => {
    if (targetThreadId === threadRef.threadId && targetEnvironmentId === threadRef.environmentId)
      return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(targetEnvironmentId, targetThreadId)),
    });
  };
  const stopTarget = async (
    stopKey: string,
    target: PanelSubagentStopTarget,
    targetEnvironmentId = environmentId,
  ) => {
    if (stoppingId !== null) return;
    setStoppingId(stopKey);
    const result =
      target.kind === "workflow"
        ? await stopWorkflowCommand({ environmentId: targetEnvironmentId, input: target.input })
        : await interruptTurn({ environmentId: targetEnvironmentId, input: target.input });
    setStoppingId(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title:
          target.kind === "workflow" ? gt`Could not stop workflow` : gt`Could not stop subagent`,
      });
    }
  };
  const confirmAndStopJob = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Stop the whole job? The lead and its helpers will be asked to stop.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    const freshLead = appAtomRegistry.get(environmentThreadShells.jobLeadRefAtom(threadRef));
    if (
      freshLead.environmentId !== leadRef.environmentId ||
      freshLead.threadId !== leadRef.threadId
    ) {
      toastManager.add({ type: "error", title: gt`The job changed. Try again.` });
      return;
    }
    const result = await interruptTurn({ environmentId, input: { threadId, wholeJob: true } });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`Could not stop the job` });
    } else if (!serverStopsWholeJob) {
      toastManager.add({
        type: "error",
        title: gt`This computer runs an older version, so some helpers may still run. Stop them one by one.`,
      });
    } else {
      const freshTree = appAtomRegistry.get(environmentThreadShells.jobTreeAtom(leadRef));
      const { unstoppable } = planJobStop(freshTree, [], { includeRoot: true });
      if (unstoppable > 0)
        toastManager.add({ type: "error", title: gt`Some agents could not be reached to stop.` });
    }
  };
  const stopWholeJob = async () => {
    if (stoppingId !== null || !canStopJob) return;
    setStoppingId(JOB_STOP_ID);
    // React Compiler can't compile `try`/`finally`.
    await confirmAndStopJob().finally(() => setStoppingId(null));
  };

  if (jobRows.length === 0) {
    const loadingEmpty =
      familyReadState === "pending" ||
      (familyReadState !== "failed" &&
        ((leadShell?.runningSubagentCount ?? 0) > 0 ||
          (leadShell?.pendingBackgroundTasks.some((task) => task.kind === "subagent") ?? false)));
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        {loadingEmpty ? (
          <>
            <Spinner size="sm" />
            <p className="text-xs text-muted-foreground">
              <T>Loading…</T>
            </p>
          </>
        ) : (
          <>
            <BotIcon aria-hidden className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">
              {familyReadState === "failed" ? (
                <T>Could not load subagents</T>
              ) : (
                <T>No subagents yet</T>
              )}
            </p>
            {familyReadState === "failed" ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  threadFamilies.refresh(appAtomRegistry, environmentId, leadRef.threadId)
                }
              >
                <T>Retry</T>
              </Button>
            ) : null}
          </>
        )}
        {jobBudgetControl}
      </div>
    );
  }

  return (
    <TooltipProvider>
      <PanelCtx
        value={{
          threadRef,
          leadRef,
          leadUnreachable,
          leadThread,
          leadProject:
            leadThread?.projectId !== undefined
              ? projectsById.get(leadThread.projectId)
              : undefined,
          projectsById,
          providers,
          providersByEnvironment,
          openSurfaceIds: new Set(openSurfaces.map((surface) => surface.id)),
          workflowMemberDescendants: overview.workflowMemberDescendants,
          stoppingId,
          expandedWorkflows,
          openPhases,
          setWorkflowExpanded: (rowKey, expanded) =>
            setExpandedWorkflows((current) => new Map(current).set(rowKey, expanded)),
          setPhaseOpen: (rowKey, phaseIndex, open) =>
            setOpenPhases((current) =>
              new Map(current).set(rowKey, new Map(current.get(rowKey)).set(phaseIndex, open)),
            ),
          canOperate,
          canOperateWorkflow,
          openSideThread: (targetThreadId, intent) => {
            const target = openSideThread({
              threadRef: scopeThreadRef(environmentId, targetThreadId),
              panelRef: threadRef,
              intent,
              navigate: (ref) =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(ref),
                }),
            });
            if (target === "panel") focusOpenedPanelThread(threadRef, targetThreadId);
          },
          openInMain,
          stopTarget: (stopKey, target, targetEnvironmentId) =>
            void stopTarget(stopKey, target, targetEnvironmentId),
        }}
      >
        <div data-testid="thread-subagents-panel" className="flex h-full min-h-0 flex-col">
          {leadUnreachable ? (
            <p role="status" className="px-2.5 py-1.5 text-2xs text-muted-foreground">
              <T>The lead's computer is not connected.</T>
            </p>
          ) : null}
          {jobBudgetControl === null ? null : <div className="p-1.5">{jobBudgetControl}</div>}
          <ScrollArea scrollFade className="min-h-0 flex-1">
            <div
              ref={(node) =>
                setScrollElement(
                  node?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null,
                )
              }
              className="flex flex-col p-1.5"
            >
              {/* A long-running thread keeps every agent it ever started; only the rows in view
                are mounted. */}
              <LegendList<JobPanelRow>
                role="list"
                aria-label={gt`Agents in this job`}
                scrollElement={scrollElement}
                data={jobRows}
                keyExtractor={(row) => row.key}
                renderItem={({ item: row }) =>
                  row.kind === "lead" ? (
                    <LeadRowItem row={row} />
                  ) : row.agent.environmentId !== leadRef.environmentId ? (
                    <ScopedJobAgentRow row={row.agent} depth={row.depth} />
                  ) : (
                    <SubagentRowItem row={row.agent} depth={row.depth} />
                  )
                }
                estimatedItemSize={60}
                drawDistance={480}
              />
              {familyReadState === "failed" ? (
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 px-2 pt-2 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate">
                    <T>Could not load subagents</T>
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      threadFamilies.refresh(appAtomRegistry, environmentId, leadRef.threadId)
                    }
                  >
                    <T>Retry</T>
                  </Button>
                </div>
              ) : null}
            </div>
          </ScrollArea>

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-2.5 py-1.5 text-2xs text-muted-foreground">
            <span className="min-w-0 truncate tabular-nums">
              {summarizeSubagentStatuses(overview.statuses, m)}
              {" · "}
              {gt`${plural(
                { count: overview.totalCount },
                {
                  one: part`${{ count: overview.totalCount }} subagent`,
                  other: part`${{ count: overview.totalCount }} subagents`,
                },
              )}`}
            </span>
            {canOperate && canStopJob ? (
              <Button
                size="xs"
                variant="destructive-outline"
                disabled={stoppingId !== null}
                onClick={() => void stopWholeJob()}
              >
                {stoppingId === JOB_STOP_ID ? (
                  <Spinner size="xs" />
                ) : (
                  <SquareIcon aria-hidden className="size-3 fill-current" />
                )}
                <T>Stop whole job</T>
              </Button>
            ) : null}
          </footer>
        </div>
      </PanelCtx>
    </TooltipProvider>
  );
}
