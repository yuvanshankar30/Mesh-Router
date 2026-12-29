import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { LegendList } from "@legendapp/list/react-native";
import {
  canStopWholeJob,
  jobLeadOverviewRow,
  mergeJobOverviewRows,
  rowTokenReport,
  type ScopedJobOverviewRow,
  decodeJobAgentTokenState,
  encodeJobAgentTokenState,
  jobTotals,
  planJobStop,
  type JobTotals,
  type JobTree,
} from "@t3tools/client-runtime/state/job-tree";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { scopeThreadShell, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  deriveThreadSubagentsOverview,
  deriveThreadTurnSubagents,
  hasAnyThreadSubagents,
  subagentThreadTarget,
  type SubagentThreadTarget,
  type ThreadSubagentOverviewRow,
  type ThreadTurnSubagents,
} from "@t3tools/client-runtime/state/thread-subagents";
import type { SubagentWorkflowGroup } from "@t3tools/client-runtime/state/subagentRuntime";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { formatDuration, formatLiveDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT, useMessages, Var } from "gt-react-native";
import { use, useMemo, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { SheetPane } from "../../components/ui/SheetPane";
import { AppText as Text } from "../../components/ui/AppText";
import { TreeBranch, TreeRow } from "../../components/ui/TreeRow";
import type { TreeRowProps, TreeRowStop } from "../../components/ui/TreeRow.types";
import { cn } from "../../lib/cn";
import { useNowAfterDeadlines } from "../../lib/clock";
import { lineLimit } from "../../lib/lineLimit";
import { LIST_SECTION_RADIUS } from "../../components/ui/ListSection";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useEnvironmentServerConfig, useProjects, useServerConfigs } from "../../state/entities";
import { useEnvironmentConnection } from "../../state/presentation";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadFamilies,
} from "../../state/threads";
import { agentsSheetFailureCount } from "../home/agentsSheetSummary";
import { useThreadListActions } from "../home/useThreadListActions";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import {
  buildSubagentProviderLookup,
  SubagentMetadataSegments,
  type SubagentProviderLookup,
} from "./SubagentRow";
import { SUBAGENT_TONE_TEXT_CLASS, SubagentStatusDot } from "./SubagentStatusDot";
import {
  agentRowDisplaySubagent,
  resolveSubagentRowPresentation,
} from "./threadAgentsPresentation";
import { useVisibleElapsedClock } from "./use-visible-second-clock";
import { useJobStop } from "./useJobStop";
import { useSubagentStop } from "./useSubagentStop";
import { MetaSeparator, ThreadWorkflowGroup } from "./ThreadWorkflowGroup";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useLinkedThreadReach } from "../../state/linkedThread";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";

import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";

const CARD_RADIUS = LIST_SECTION_RADIUS;

type AgentNode = {
  readonly row: ThreadSubagentOverviewRow;
  readonly children: AgentNode[];
};

type TrunkLine = { readonly level: number; readonly active: boolean };

type AgentsListItem =
  | {
      readonly kind: "agent";
      readonly key: string;
      readonly row: ThreadSubagentOverviewRow;
      readonly level: number;
      readonly branch: TreeRowProps["branch"];
      readonly stem: TreeRowProps["stem"];
      readonly trunkLines: ReadonlyArray<TrunkLine>;
      readonly firstInCard: boolean;
      readonly lastInCard: boolean;
      readonly topDivider: boolean;
      readonly gapBefore: boolean;
    }
  | {
      readonly kind: "workflow";
      readonly key: string;
      readonly row: ThreadSubagentOverviewRow;
      readonly group: SubagentWorkflowGroup;
      readonly subagent: OrchestrationV2Subagent;
      readonly gapBefore: boolean;
    };

/** Rebuilds the tree from rows flattened parent-first with their depth. */
function nestAgentRows(rows: ReadonlyArray<ThreadSubagentOverviewRow>): AgentNode[] {
  const roots: AgentNode[] = [];
  const path: AgentNode[] = [];
  for (const row of rows) {
    const node: AgentNode = { row, children: [] };
    while (path.length > 0 && path.at(-1)!.row.depth >= row.depth) path.pop();
    (path.at(-1)?.children ?? roots).push(node);
    path.push(node);
  }
  return roots;
}

/**
 * Flattens agent trees and workflow cards into virtualizable rows while preserving grouped card
 * corners, hairline dividers, and ancestor vertical trunk rails.
 */
function flattenOverviewToListItems(
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
  startWithGap: boolean,
): AgentsListItem[] {
  const items: AgentsListItem[] = [];
  let pendingCardRows: Array<{
    readonly row: ThreadSubagentOverviewRow;
    readonly level: number;
    readonly branch: TreeRowProps["branch"];
    readonly stem: TreeRowProps["stem"];
    readonly trunkLines: ReadonlyArray<TrunkLine>;
    readonly topDivider: boolean;
  }> = [];

  const flushCard = () => {
    if (pendingCardRows.length === 0) return;
    const gapBefore = items.length > 0 || startWithGap;
    const lastIndex = pendingCardRows.length - 1;
    for (let i = 0; i < pendingCardRows.length; i += 1) {
      const entry = pendingCardRows[i]!;
      items.push({
        kind: "agent",
        key: entry.row.key,
        row: entry.row,
        level: entry.level,
        branch: entry.branch,
        stem: entry.stem,
        trunkLines: entry.trunkLines,
        firstInCard: i === 0,
        lastInCard: i === lastIndex,
        topDivider: entry.topDivider,
        gapBefore: i === 0 && gapBefore,
      });
    }
    pendingCardRows = [];
  };

  const pushSubtree = (
    node: AgentNode,
    level: number,
    branch: TreeRowProps["branch"],
    trunkLines: ReadonlyArray<TrunkLine>,
    isRootSiblingAfterFirst: boolean,
  ) => {
    const stem =
      node.children.length === 0
        ? null
        : { active: node.children.some((child) => child.row.subtreeActive) };
    pendingCardRows.push({
      row: node.row,
      level,
      branch,
      stem,
      trunkLines,
      topDivider: isRootSiblingAfterFirst,
    });
    for (let i = 0; i < node.children.length; i += 1) {
      const child = node.children[i]!;
      const next = node.children[i + 1];
      const childLevel = level + 1;
      const childTrunks =
        next !== undefined
          ? [...trunkLines, { level: childLevel, active: next.row.subtreeActive }]
          : trunkLines;
      pushSubtree(
        child,
        childLevel,
        { last: next === undefined, active: child.row.subtreeActive },
        childTrunks,
        false,
      );
    }
  };

  const roots = nestAgentRows(rows);
  for (const node of roots) {
    const { workflowGroup, subagent, rawSubagent } = node.row;
    if (workflowGroup === null || subagent === null) {
      pushSubtree(node, 0, null, [], pendingCardRows.length > 0);
      continue;
    }
    flushCard();
    items.push({
      kind: "workflow",
      key: node.row.key,
      row: node.row,
      group: workflowGroup,
      subagent: rawSubagent ?? subagent,
      gapBefore: items.length > 0 || startWithGap,
    });
    for (const child of node.children) {
      pushSubtree(child, 0, null, [], pendingCardRows.length > 0);
    }
  }
  flushCard();
  return items;
}

type AgentsTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

type ThreadAgentsSheetProps = StaticScreenProps<AgentsTarget> & {
  readonly presentation?: "sheet" | "inspector";
};

const EMPTY_SUBAGENTS_SOURCE_ATOM = Atom.make<Pick<
  OrchestrationV2ThreadProjection,
  "runs" | "subagents"
> | null>(null).pipe(Atom.withLabel("mobile-thread-subagents-source:empty"));
const EMPTY_DESCENDANT_SUBAGENTS_ATOM = Atom.make<ReadonlyArray<OrchestrationV2ThreadShell>>(
  [],
).pipe(Atom.withLabel("mobile-thread-descendant-subagents:empty"));
const EMPTY_THREAD_SHELL_ATOM = Atom.make<EnvironmentThreadShell | null>(null).pipe(
  Atom.withLabel("mobile-thread-running-subagents:empty"),
);
const NO_FAMILY_READ_ATOM = Atom.make(AsyncResult.initial());
const EMPTY_JOB_LEAD_ATOM = Atom.make<AgentsTarget | null>(null);
const EMPTY_JOB_ATOM = Atom.make<JobTree | null>(null);
const NO_FAMILY_MOUNT_ATOM = Atom.make(null).pipe(
  Atom.withLabel("mobile-thread-family-mount:empty"),
);

function useMountThreadFamily(target: AgentsTarget | null, scope: "badge" | "sheet"): void {
  useAtomMount(
    target === null
      ? NO_FAMILY_MOUNT_ATOM
      : threadFamilies.mountAtom(target.environmentId, target.threadId, scope),
  );
}

/** This turn's agents, without the archived children the agents sheet leaves out. */
export function useThreadTurnSubagents(target: AgentsTarget | null): ThreadTurnSubagents | null {
  const familySettled = useAtomValue(
    target === null
      ? NO_FAMILY_READ_ATOM
      : threadFamilies.familyAtom(target.environmentId, target.threadId),
    (result) => threadFamilyRead(result) === "settled",
  );
  const subagentsSource = useAtomValue(
    target === null
      ? EMPTY_SUBAGENTS_SOURCE_ATOM
      : environmentThreadDetails.subagentsSourceAtom(target),
  );
  const descendantShells = useAtomValue(
    target === null
      ? EMPTY_DESCENDANT_SUBAGENTS_ATOM
      : environmentThreadShells.descendantSubagentsAtom(target),
  );
  if (subagentsSource === null) return null;
  return deriveThreadTurnSubagents(subagentsSource, {
    shells: descendantShells,
    childShellsComplete: familySettled,
  });
}

export function useThreadHasSubagents(target: AgentsTarget | null): boolean {
  useMountThreadFamily(target, "badge");
  const familySettled = useAtomValue(
    target === null
      ? NO_FAMILY_READ_ATOM
      : threadFamilies.familyAtom(target.environmentId, target.threadId),
    (result) => threadFamilyRead(result) === "settled",
  );
  const subagentsSource = useAtomValue(
    target === null
      ? EMPTY_SUBAGENTS_SOURCE_ATOM
      : environmentThreadDetails.subagentsSourceAtom(target),
  );
  const descendantShells = useAtomValue(
    target === null
      ? EMPTY_DESCENDANT_SUBAGENTS_ATOM
      : environmentThreadShells.descendantSubagentsAtom(target),
  );
  const hasRunningSubagent = useAtomValue(
    target === null
      ? EMPTY_THREAD_SHELL_ATOM
      : environmentThreadShells.quietThreadShellAtom(target),
    (shell) => (shell?.runningSubagentCount ?? 0) > 0,
  );
  const lead = useAtomValue(
    target === null ? EMPTY_JOB_LEAD_ATOM : environmentThreadShells.jobLeadRefAtom(target),
  );
  // Forks and launched helpers are members with no subagent record.
  const hasMembers = useAtomValue(
    target === null ? EMPTY_JOB_ATOM : environmentThreadShells.jobTreeAtom(target),
    (job) => (job?.nodes.length ?? 0) > 0,
  );
  if (target === null) return false;
  if (hasMembers) return true;
  if (
    lead !== null &&
    (lead.threadId !== target.threadId || lead.environmentId !== target.environmentId)
  )
    return true;
  if (hasRunningSubagent) return true;
  return hasAnyThreadSubagents({
    currentThreadId: target.threadId,
    projection: subagentsSource,
    shells: descendantShells,
    childShellsComplete: familySettled,
  });
}

type ThreadJobData = {
  descendantShells: ReadonlyArray<OrchestrationV2ThreadShell>;
  overview: ReturnType<typeof deriveThreadSubagentsOverview>;
  job: JobTree;
  jobRows: ReadonlyArray<ReturnType<typeof deriveThreadSubagentsOverview>["rows"][number]>;
  totals: JobTotals;
};
function useThreadJobData(target: AgentsTarget): ThreadJobData;
function useThreadJobData(target: AgentsTarget | null): ThreadJobData | null;
function useThreadJobData(target: AgentsTarget | null): ThreadJobData | null {
  const familyReadState = threadFamilyRead(
    useAtomValue(
      target === null
        ? NO_FAMILY_READ_ATOM
        : threadFamilies.familyAtom(target.environmentId, target.threadId),
    ),
  );
  const subagentsSource = useAtomValue(
    target === null
      ? EMPTY_SUBAGENTS_SOURCE_ATOM
      : environmentThreadDetails.subagentsSourceAtom(target),
  );
  const descendantShells = useAtomValue(
    target === null
      ? EMPTY_DESCENDANT_SUBAGENTS_ATOM
      : environmentThreadShells.descendantSubagentsAtom(target),
  );
  const messages = useMessages();
  const childShellsComplete = familyReadState === "settled";
  const overview = useMemo(
    () =>
      target === null
        ? null
        : deriveThreadSubagentsOverview({
            currentThreadId: target.threadId,
            projection: subagentsSource,
            shells: descendantShells,
            childShellsComplete,
            resolve: messages,
          }),
    [target, subagentsSource, descendantShells, childShellsComplete, messages],
  );
  const job = useAtomValue(
    target === null ? EMPTY_JOB_ATOM : environmentThreadShells.jobTreeAtom(target),
  );
  const jobRows = useMemo(
    () =>
      overview === null
        ? null
        : [...overview.rows, ...[...overview.workflowMemberDescendants.values()].flat()],
    [overview],
  );
  const totals = useMemo(
    () => (job === null || jobRows === null ? null : jobTotals(job, jobRows)),
    [job, jobRows],
  );
  if (overview === null || job === null || jobRows === null || totals === null) {
    return null;
  }
  return { descendantShells, overview, job, jobRows, totals };
}

/** The chat whose job is shown: its lead's, or its own when the lead's computer can't be reached. */
function useJobTarget(
  requested: AgentsTarget,
  wholeJob: boolean,
): { readonly target: AgentsTarget; readonly leadUnreachable: boolean };
function useJobTarget(
  requested: AgentsTarget | null,
  wholeJob: boolean,
): { readonly target: AgentsTarget | null; readonly leadUnreachable: boolean };
function useJobTarget(requested: AgentsTarget | null, wholeJob: boolean) {
  const lead = useAtomValue(
    requested === null ? EMPTY_JOB_LEAD_ATOM : environmentThreadShells.jobLeadRefAtom(requested),
  );
  const leadPhase = useEnvironmentConnection(lead?.environmentId ?? null).connection?.phase;
  // A lead on a computer this phone cannot reach leaves only the open agent's own helpers.
  const leadUnreachable =
    wholeJob &&
    lead !== null &&
    lead.environmentId !== requested?.environmentId &&
    leadPhase !== "connected";
  return {
    target: wholeJob && !leadUnreachable && lead !== null ? lead : requested,
    leadUnreachable,
  };
}

/** The chat's whole job counts, as the agents sheet shows them, for the chat's agents pill. */
export function useThreadJobTotals(target: AgentsTarget | null): JobTotals | null {
  const { target: shown } = useJobTarget(target, true);
  useMountThreadFamily(shown, "badge");
  return useThreadJobData(shown)?.totals ?? null;
}

/** The chat's whole job: its agents, their helpers, the totals and "Stop all". */
export function useThreadJob(
  requested: AgentsTarget,
  /** The background-work view retains its chat-specific stop behavior. */
  options?: { readonly stopsChat?: boolean; readonly wholeJob?: boolean },
) {
  useMountThreadFamily(requested, "sheet");
  const { target, leadUnreachable } = useJobTarget(requested, options?.wholeJob === true);
  useMountThreadFamily(target, "sheet");
  const { descendantShells, overview, job, jobRows, totals } = useThreadJobData(target);
  const leadShell = useAtomValue(environmentThreadShells.quietJobShellAtom(target));
  const serverConfigs = useServerConfigs();
  const wholeJob = options?.wholeJob === true;
  const resetDeadlines: number[] = [];
  if (leadShell?.source.usageLimitResetAt != null) {
    resetDeadlines.push(Date.parse(leadShell.source.usageLimitResetAt));
  }
  for (const node of job.nodes) {
    if (node.thread.source.usageLimitResetAt != null) {
      resetDeadlines.push(Date.parse(node.thread.source.usageLimitResetAt));
    }
  }
  const nowMs = useNowAfterDeadlines(resetDeadlines);
  const settingsByEnvironment = new Map(
    [...serverConfigs.entries()].map(([envId, config]) => [envId, config.settings]),
  );
  const canStopWhole = canStopWholeJob({
    leadUnreachable,
    leadShell,
    job,
    runningCount: totals.running,
    settingsByEnvironment,
    nowMs,
  });
  const stopPlan = planJobStop(job, jobRows, { includeRoot: wholeJob });
  const jobStop = useJobStop({
    environmentId: target.environmentId,
    ...stopPlan,
    targets: wholeJob && !canStopWhole ? [] : stopPlan.targets,
    chat: options?.stopsChat ? target.threadId : undefined,
    wholeJob,
    requestRef: requested,
  });
  return {
    descendantShells,
    overview,
    job,
    jobRows,
    totals,
    jobStop,
    target,
    leadShell,
    leadUnreachable,
  };
}

export function ThreadAgentsSheet(props: ThreadAgentsSheetProps) {
  const requested = props.route.params;
  const isInspector = props.presentation === "inspector";
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openLinkedRead = useOpenLinkedThreadRead();
  const closeInspectorSheet = use(InspectorSheetContext);
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const { confirmDeleteThread } = useThreadListActions();

  const {
    descendantShells,
    overview,
    job,
    jobRows,
    totals,
    jobStop,
    target,
    leadShell,
    leadUnreachable,
  } = useThreadJob(requested, { wholeJob: true });
  const failedAgentCount = agentsSheetFailureCount(job.nodes, jobRows);
  const parentShell = leadShell?.source ?? null;
  const serverConfig = useEnvironmentServerConfig(target.environmentId);
  const allProjects = useProjects();

  const providerLookup = buildSubagentProviderLookup(serverConfig);
  const projectsById = new Map<ProjectId, OrchestrationProjectShell>();
  for (const project of allProjects) {
    if (project.environmentId === target.environmentId) {
      projectsById.set(project.id, project);
    }
  }
  const shellsById = new Map<ThreadId, OrchestrationV2ThreadShell>();
  if (parentShell !== null) shellsById.set(parentShell.id, parentShell);
  for (const shell of descendantShells) {
    shellsById.set(shell.id, shell);
  }

  const reachSubagents = [
    ...overview.rows.flatMap((row) => (row.subagent === null ? [] : [row.subagent])),
    ...[...overview.workflowMemberDescendants.values()].flatMap((descendants) =>
      descendants.flatMap((row) => (row.subagent === null ? [] : [row.subagent])),
    ),
  ];
  const reach = useLinkedThreadReach(target.environmentId, reachSubagents);
  const mergedRows = mergeJobOverviewRows(
    job,
    overview.rows,
    [...overview.workflowMemberDescendants.values()].flat(),
  );
  const scopedRows: ReadonlyArray<ScopedJobOverviewRow> = [
    ...(leadShell === null ? [] : [{ ...jobLeadOverviewRow(leadShell), lead: !leadUnreachable }]),
    ...mergedRows.map((row) => ({ ...row, depth: row.depth + (leadShell === null ? 0 : 1) })),
  ];
  const rowScopes = new Map(scopedRows.map((row) => [row.key, row]));
  const labels = useSavedEnvironmentLabels();
  const hasLiveAgent =
    totals.running > 0 || (leadShell !== null && jobLeadOverviewRow(leadShell).active);

  const openChildThread = (child: SubagentThreadTarget, title: string | null = null) => {
    void Haptics.selectionAsync();
    if (child.linked !== undefined) {
      if (closeInspectorSheet !== null) {
        closeInspectorSheet(() =>
          openLinkedRead(child, child.linked!, title, {
            source: requested,
            replace: false,
            fromAgents: true,
          }),
        );
        return;
      }
      openLinkedRead(child, child.linked, title, {
        source: requested,
        replace: !isInspector,
        fromAgents: true,
      });
      return;
    }
    if (
      closeInspectorSheet === null &&
      openInspector(requested, {
        type: "thread",
        environmentId: child.environmentId,
        threadId: child.threadId,
        fromAgents: true,
      })
    ) {
      return;
    }
    if (closeInspectorSheet !== null) {
      closeInspectorSheet(() =>
        navigation.dispatch(
          StackActions.push("Thread", {
            environmentId: child.environmentId,
            threadId: child.threadId,
          }),
        ),
      );
      return;
    }
    // Replace a standalone leaf sheet so the child enters the stack cleanly; push if an inspector fell back mid-resize.
    navigation.dispatch(
      (isInspector ? StackActions.push : StackActions.replace)("Thread", {
        environmentId: child.environmentId,
        threadId: child.threadId,
      }),
    );
  };

  const [selectedPhaseByWorkflow, setSelectedPhaseByWorkflow] = useState<
    Readonly<Record<string, string | null>>
  >({});

  const tree: AgentTreeContext = {
    environmentId: target.environmentId,
    currentRef: requested,
    reach,
    tickSeconds: hasLiveAgent,
    providerLookup,
    parentShell,
    shellsById,
    projectsById,
    onOpen: openChildThread,
    onDelete: (child) => confirmDeleteThread(scopeThreadShell(target.environmentId, child)),
  };

  const listItems: AgentsListItem[] = flattenOverviewToListItems(scopedRows, false);

  const content = (
    <LegendList
      renderScrollComponent={NativeScrollView}
      nestedScrollEnabled
      data={listItems}
      ListHeaderComponent={
        <>
          {leadUnreachable ? (
            <Text textRole="label" className="pb-2 text-foreground-muted">
              <T>The lead's computer is not connected.</T>
            </Text>
          ) : null}
          {scopedRows.length > 0 ? (
            <JobSummary totals={totals} stop={jobStop} failed={failedAgentCount} />
          ) : null}
        </>
      }
      ListEmptyComponent={
        <Text className="pt-6 text-center text-sm text-foreground-muted">
          <T>No agents yet</T>
        </Text>
      }
      extraData={{ tree, selectedPhaseByWorkflow }}
      keyExtractor={(item) => item.key}
      estimatedItemSize={76}
      recycleItems
      // UIKit must inset content beneath the floating translucent iOS header.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        paddingHorizontal: 20,
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 16) + 8,
      }}
      renderItem={({ item }) => {
        if (item.kind === "workflow") {
          return (
            <View style={item.gapBefore ? { marginTop: 16 } : undefined}>
              <ThreadWorkflowGroup
                key={item.key}
                environmentId={target.environmentId}
                subagent={item.subagent}
                group={item.group}
                selectedPhase={selectedPhaseByWorkflow[item.key] ?? null}
                onSelectPhase={(phase) =>
                  setSelectedPhaseByWorkflow((current) => ({ ...current, [item.key]: phase }))
                }
                memberDescendants={overview.workflowMemberDescendants}
                renderDescendants={(rows) => (
                  <AgentBranches nodes={nestAgentRows(rows)} level={1} tree={tree} />
                )}
                onOpen={(threadId) =>
                  openChildThread({ environmentId: target.environmentId, threadId })
                }
              />
            </View>
          );
        }
        return (
          <View
            className="overflow-hidden border-continuous border-border bg-grouped-card"
            style={{
              marginTop: item.gapBefore ? 16 : 0,
              borderTopLeftRadius: item.firstInCard ? CARD_RADIUS : 0,
              borderTopRightRadius: item.firstInCard ? CARD_RADIUS : 0,
              borderBottomLeftRadius: item.lastInCard ? CARD_RADIUS : 0,
              borderBottomRightRadius: item.lastInCard ? CARD_RADIUS : 0,
              borderTopWidth: item.topDivider ? StyleSheet.hairlineWidth : 0,
            }}
          >
            <AgentRow
              row={item.row}
              level={item.level}
              branch={item.branch}
              stem={item.stem}
              trunkLines={item.trunkLines}
              tree={
                rowScopes.get(item.key)?.environmentId !== undefined &&
                rowScopes.get(item.key)?.environmentId !== tree.environmentId
                  ? {
                      ...tree,
                      environmentId: rowScopes.get(item.key)!.environmentId,
                      linkedComputer: {
                        label: labels.get(rowScopes.get(item.key)!.environmentId) ?? null,
                      },
                      onDelete: (child) =>
                        confirmDeleteThread(
                          scopeThreadShell(rowScopes.get(item.key)!.environmentId, child),
                        ),
                    }
                  : tree
              }
            />
          </View>
        );
      }}
    />
  );

  const count = totals.running;
  const subtitle = hasLiveAgent
    ? gt`${plural({ count }, { one: part`${{ count }} running`, other: part`${{ count }} running` })}`
    : undefined;

  if (isInspector) {
    return (
      <SheetPane surface="screen">
        <AppBar title={gt`Agents`} subtitle={subtitle} />
        <ScreenContent insetHorizontal>{content}</ScreenContent>
      </SheetPane>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt`Agents`} subtitle={subtitle} onClose={() => navigation.goBack()} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}

type AgentTreeContext = {
  readonly environmentId: EnvironmentId;
  readonly currentRef: AgentsTarget;
  readonly reach: ReturnType<typeof useLinkedThreadReach>;
  readonly tickSeconds: boolean;
  readonly providerLookup: SubagentProviderLookup;
  readonly parentShell: OrchestrationV2ThreadShell | null;
  readonly shellsById: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>;
  readonly projectsById: ReadonlyMap<ProjectId, OrchestrationProjectShell>;
  readonly onOpen: (child: SubagentThreadTarget, title: string | null) => void;
  readonly onDelete: (child: OrchestrationV2ThreadShell) => void;
  /** Set on a linked computer's rows. The provider and projects above belong to this chat's computer. */
  readonly linkedComputer?: { readonly label: string | null };
};

function AgentSubtree(props: {
  readonly node: AgentNode;
  readonly level: number;
  readonly branch: TreeRowProps["branch"];
  readonly tree: AgentTreeContext;
}) {
  const { node, tree } = props;
  return (
    <>
      <AgentRow
        row={node.row}
        level={props.level}
        branch={props.branch}
        stem={
          node.children.length === 0
            ? null
            : { active: node.children.some((child) => child.row.subtreeActive) }
        }
        tree={tree}
      />
      <AgentBranches nodes={node.children} level={props.level + 1} tree={tree} />
    </>
  );
}

function AgentBranches(props: {
  readonly nodes: ReadonlyArray<AgentNode>;
  readonly level: number;
  readonly tree: AgentTreeContext;
}) {
  return props.nodes.map((child, index) => {
    const next = props.nodes[index + 1];
    return (
      <TreeBranch
        key={child.row.key}
        level={props.level}
        continues={next !== undefined}
        active={next?.row.subtreeActive ?? false}
      >
        <AgentSubtree
          node={child}
          level={props.level}
          branch={{ last: next === undefined, active: child.row.subtreeActive }}
          tree={props.tree}
        />
      </TreeBranch>
    );
  });
}

function AgentRow(props: {
  readonly row: ThreadSubagentOverviewRow;
  readonly level: number;
  readonly branch: TreeRowProps["branch"];
  readonly stem: TreeRowProps["stem"];
  readonly trunkLines?: ReadonlyArray<TrunkLine>;
  readonly tree: AgentTreeContext;
}) {
  if (props.row.stopTarget !== null) {
    return <StoppableAgentRow key={props.row.key} {...props} />;
  }
  return <AgentRowBody {...props} stop={null} />;
}

function StoppableAgentRow(props: {
  readonly row: ThreadSubagentOverviewRow;
  readonly level: number;
  readonly branch: TreeRowProps["branch"];
  readonly stem: TreeRowProps["stem"];
  readonly trunkLines?: ReadonlyArray<TrunkLine>;
  readonly tree: AgentTreeContext;
}) {
  const { row, tree } = props;
  const stop = useSubagentStop({
    environmentId: tree.environmentId,
    subagent: row.rawSubagent ?? row.subagent,
    childThreadId: row.childThreadId,
    childShell: row.childShell,
    active: row.active,
    stopTarget: row.stopTarget,
  });
  return <AgentRowBody {...props} stop={stop} />;
}

function AgentRowBody(props: {
  readonly row: ThreadSubagentOverviewRow;
  readonly level: number;
  readonly branch: TreeRowProps["branch"];
  readonly stem: TreeRowProps["stem"];
  readonly trunkLines?: ReadonlyArray<TrunkLine>;
  readonly tree: AgentTreeContext;
  readonly stop: TreeRowStop | null;
}) {
  const { row, tree } = props;
  const gt = useGT();
  const messages = useMessages();
  const { fontScale } = useWindowDimensions();
  const { childShell } = row;
  const displaySubagent = agentRowDisplaySubagent(row);
  if (displaySubagent === null) return null;

  const target: SubagentThreadTarget | null =
    row.subagent !== null
      ? subagentThreadTarget(
          row.subagent,
          tree.environmentId,
          tree.reach.ownConnection,
          tree.reach.isLinked,
        )
      : row.childThreadId !== null
        ? { environmentId: tree.environmentId, threadId: row.childThreadId }
        : null;
  const presentation = resolveSubagentRowPresentation(displaySubagent, target !== null, messages);
  const current =
    target !== null &&
    target.environmentId === tree.currentRef.environmentId &&
    target.threadId === tree.currentRef.threadId;
  const lead = "lead" in row && row.lead === true;
  const runsOn = tree.linkedComputer?.label ?? presentation.runsOn;

  return (
    <TreeRow
      level={props.level}
      branch={props.branch}
      stem={props.stem}
      trunkLines={props.trunkLines}
      wrapMeta
      leading={<SubagentStatusDot tone={presentation.tone} placement="sheet" halo />}
      title={lead ? gt`Lead · ${{ title: presentation.title }}` : presentation.title}
      meta={
        <>
          <Text
            textRole="label"
            className={cn("shrink-0 font-t3-medium", SUBAGENT_TONE_TEXT_CLASS[presentation.tone])}
          >
            {presentation.statusLabel}
          </Text>
          {current ? (
            <Text textRole="label" className="shrink-0 text-foreground-muted">
              <T>Open now</T>
            </Text>
          ) : null}
          <AgentElapsed row={row} tickSeconds={tree.tickSeconds} />
          <ThreadRowTokens environmentId={tree.environmentId} row={row} />
          {runsOn !== null ? (
            <>
              <MetaSeparator />
              <Text
                textRole="label"
                numberOfLines={lineLimit(1, fontScale)}
                className="shrink text-foreground-muted"
              >
                <T>
                  on <Var>{runsOn}</Var>
                </T>
              </Text>
            </>
          ) : null}
          <MetaSeparator />
          <SubagentMetadataSegments
            environmentId={tree.environmentId}
            subagent={displaySubagent}
            // Left out on a linked computer's rows, which then read that computer's own.
            hoisted={
              tree.linkedComputer === undefined
                ? {
                    providerLookup: tree.providerLookup,
                    parentShell: tree.shellsById.get(row.parentThreadId) ?? tree.parentShell,
                    childShell: row.childShell,
                    projectsById: tree.projectsById,
                  }
                : undefined
            }
          />
        </>
      }
      footer={
        presentation.detail || row.subagent?.accountReason ? (
          <>
            {row.subagent?.accountReason ? (
              <Text textRole="label" className="text-foreground-muted">
                {row.subagent.accountReason}
              </Text>
            ) : null}
            {presentation.detail ? (
              <Text
                textRole="label"
                numberOfLines={lineLimit(3, fontScale)}
                className={cn(
                  "text-foreground-muted",
                  presentation.tone === "failed" && SUBAGENT_TONE_TEXT_CLASS.failed,
                )}
              >
                {presentation.detail}
              </Text>
            ) : null}
          </>
        ) : null
      }
      onPress={
        target === null || current ? undefined : () => tree.onOpen(target, displaySubagent.title)
      }
      accessibilityHint={
        target === null
          ? gt`Provider-managed agent. Its work appears in the transcript.`
          : target.linked === undefined
            ? gt`Opens this agent's thread`
            : gt`Opens a read-only view of this agent's thread on ${{ label: target.linked.label }}`
      }
      stop={props.stop}
      onDelete={
        childShell === null || row.subtreeActive
          ? null
          : {
              label: gt({ context: "verb, thread action" })`Delete`,
              onPress: () => tree.onDelete(childShell),
            }
      }
    />
  );
}

function ThreadRowTokens(props: {
  readonly environmentId: EnvironmentId;
  readonly row: ThreadSubagentOverviewRow;
}) {
  const { row } = props;
  const report = rowTokenReport(row);
  if (report.kind === "total") return <AgentTokens tokensUsed={report.tokens} kind="total" />;
  const threadId = row.childThreadId ?? row.subagent?.remoteChild?.threadId;
  if (threadId === undefined || threadId === null)
    return <AgentTokens tokensUsed={null} kind="context" />;
  return (
    <ThreadContextTokens
      environmentId={row.subagent?.remoteChild?.environmentId ?? props.environmentId}
      threadId={threadId}
      fallbackThread={row.childShell}
    />
  );
}

function ThreadContextTokens(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly fallbackThread: OrchestrationV2ThreadShell | null;
}) {
  const ref = scopeThreadRef(props.environmentId, props.threadId);
  const tokenState = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(ref),
    encodeJobAgentTokenState,
  );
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
        : null;
  return <AgentTokens tokensUsed={tokens} kind="context" />;
}

function AgentTokens(props: {
  readonly tokensUsed: number | null | undefined;
  readonly kind: "context" | "total";
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  if (props.tokensUsed == null)
    return (
      <>
        <MetaSeparator />
        <Text textRole="label" className="shrink-0 text-foreground-muted">
          <T>Tokens unknown</T>
        </Text>
      </>
    );
  const tokens = formatTokens(props.tokensUsed, locale);
  return (
    <Text textRole="label" className="shrink-0 tabular-nums text-foreground-muted">
      {props.kind === "context"
        ? gt`· ${{ tokens }} tokens in context`
        : gt`· ${{ tokens }} tokens`}
    </Text>
  );
}

function JobSummary(props: {
  readonly totals: JobTotals;
  readonly stop: ReturnType<typeof useJobStop>;
  readonly failed: number;
}) {
  const gt = useGT();
  const { running, total: count } = props.totals;
  const locale = useFormattingLocale();
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-2 pb-3">
      <View className="flex-row flex-wrap gap-1">
        <Text textRole="label" className="text-foreground-muted">
          {gt`${plural(
            { count },
            {
              one: part`${{ running }} of ${{ count }} agent running`,
              other: part`${{ running }} of ${{ count }} agents running`,
            },
          )}`}
        </Text>
        {props.totals.tokens !== null ? (
          <>
            <MetaSeparator />
            <Text
              textRole="label"
              className="text-foreground-muted"
            >{gt`${{ count: formatTokens(props.totals.tokens, locale) }} reported tokens`}</Text>
          </>
        ) : null}
        {props.failed > 0 ? (
          <>
            <MetaSeparator />
            <Text textRole="label" className="shrink-0 tabular-nums text-danger-foreground">
              {gt`${{ count: props.failed }} failed`}
            </Text>
          </>
        ) : null}
      </View>
      {props.stop === null ? null : (
        <Button
          label={gt`Stop whole job`}
          tone="danger"
          size="compact"
          loading={props.stop.stopping}
          onPress={props.stop.onPress}
        />
      )}
    </View>
  );
}

function AgentElapsed(props: {
  readonly row: Pick<ThreadSubagentOverviewRow, "status" | "startedAt" | "completedAt">;
  readonly tickSeconds: boolean;
}) {
  if (isOrchestrationV2WorkActive(props.row.status)) {
    return <LiveAgentElapsed row={props.row} tickSeconds={props.tickSeconds} />;
  }
  return <SettledAgentElapsed row={props.row} />;
}

function SettledAgentElapsed(props: {
  readonly row: Pick<ThreadSubagentOverviewRow, "status" | "startedAt" | "completedAt">;
}) {
  const messages = useMessages();
  const elapsedMs = deriveSubagentElapsedMs(
    {
      status: props.row.status,
      startedAt: props.row.startedAt === null ? null : DateTime.formatIso(props.row.startedAt),
      completedAt:
        props.row.completedAt === null ? null : DateTime.formatIso(props.row.completedAt),
    },
    0,
  );
  if (elapsedMs === null || elapsedMs === 0) return null;
  return (
    <>
      <MetaSeparator />
      <Text textRole="label" className="shrink-0 tabular-nums text-foreground-muted">
        {formatDuration(elapsedMs, messages)}
      </Text>
    </>
  );
}

function LiveAgentElapsed(props: {
  readonly row: Pick<ThreadSubagentOverviewRow, "status" | "startedAt" | "completedAt">;
  readonly tickSeconds: boolean;
}) {
  const elapsed = useSubagentElapsed(props.row, props.tickSeconds);
  return elapsed === null ? null : (
    <>
      <MetaSeparator />
      <Text textRole="label" className="shrink-0 tabular-nums text-foreground-muted">
        {elapsed}
      </Text>
    </>
  );
}

export function useSubagentElapsed(
  timing: Pick<ThreadSubagentOverviewRow, "status" | "startedAt" | "completedAt">,
  tickSeconds: boolean,
): string | null {
  const running = isOrchestrationV2WorkActive(timing.status);
  const nowMs = useVisibleElapsedClock(
    tickSeconds && running && timing.startedAt ? DateTime.toEpochMillis(timing.startedAt) : null,
  );
  const messages = useMessages();
  const locale = useFormattingLocale();
  const elapsedMs = deriveSubagentElapsedMs(
    {
      status: timing.status,
      startedAt: timing.startedAt === null ? null : DateTime.formatIso(timing.startedAt),
      completedAt: timing.completedAt === null ? null : DateTime.formatIso(timing.completedAt),
    },
    nowMs,
  );
  if (elapsedMs === null || (!running && elapsedMs === 0)) return null;
  return running
    ? formatLiveDuration(elapsedMs, messages, locale)
    : formatDuration(elapsedMs, messages);
}
