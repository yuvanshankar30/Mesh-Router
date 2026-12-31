/** What a chat's side panel lists: outputs, connectors and background tasks. No React. */
import type { AgentToolsList } from "@meshrouter/contracts/agentTools";
import type { EnvironmentId, ProjectId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { ChatFileAttachment } from "@meshrouter/contracts/chatAttachment";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2ThreadProjection,
} from "@meshrouter/contracts/orchestrationV2";
import type { McpGatewayServer, McpGatewayServers } from "@meshrouter/contracts/provider";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { McpStartupFailure, ServerProvider } from "@meshrouter/contracts/server";
import type { ServerSettings } from "@meshrouter/contracts/settings";
import { isAgentMcpServerOff } from "@meshrouter/shared/agentTools";
import { isPullRequestWatchTask } from "@meshrouter/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { commandDisplayText } from "../work-log/commandLabel.ts";
import {
  isJobNodeWorking,
  jobOutcomeCounts,
  type JobStopTarget,
  type JobTree,
  planJobStop,
  rowThreadId,
} from "./jobTree.ts";
import type { ThreadStructureTurnItem } from "./models.ts";
import { formatSubagentDisplayTitle } from "./subagentDisplay.ts";
import type { ThreadSubagentOverviewRow } from "./threadSubagents.ts";

/** How many rows a section lists before "Show more". */
export const THREAD_PANEL_ROWS_VISIBLE = 5;

export type ThreadOutput = { readonly key: string; readonly name: string } & (
  | { readonly kind: "image"; readonly attachmentId: string }
  | { readonly kind: "attachment"; readonly attachment: ChatFileAttachment }
  | { readonly kind: "file"; readonly path: string }
);

const isFileAttachment = Schema.is(ChatFileAttachment);

const baseName = (path: string) => path.split(/[/\\]/).findLast((part) => part !== "") ?? path;

/** Files the agent attached to a reply or created, newest first, each once under its last name. */
export function threadOutputs(
  projection: Pick<OrchestrationV2ThreadProjection, "runs"> & {
    readonly turnItems: ReadonlyArray<ThreadStructureTurnItem>;
  },
): ReadonlyArray<ThreadOutput> {
  const rolledBack = new Set(
    projection.runs.filter((run) => run.status === "rolled_back").map((run) => run.id),
  );
  const outputs = new Map<string, ThreadOutput>();
  // Deleting first moves a repeated output to the end, which is its newest place.
  const put = (output: ThreadOutput) => {
    outputs.delete(output.key);
    outputs.set(output.key, output);
  };
  const applyFile = (operation: string | undefined, path: string, oldPath?: string) => {
    if (operation === "create" || operation === "add") {
      put({ key: `file:${path}`, kind: "file", name: baseName(path), path });
    } else if (operation === "delete") {
      outputs.delete(`file:${path}`);
    } else if (operation === "move" && oldPath !== undefined && outputs.has(`file:${oldPath}`)) {
      outputs.delete(`file:${oldPath}`);
      put({ key: `file:${path}`, kind: "file", name: baseName(path), path });
    }
  };
  for (const item of projection.turnItems) {
    if (item.runId !== null && rolledBack.has(item.runId)) continue;
    if (item.type === "assistant_message") {
      for (const attachment of item.attachments ?? []) {
        const { id, name } = attachment;
        const key = `attachment:${id}`;
        // A kind this app does not know has nothing to open it with.
        if (attachment.type === "image") put({ key, kind: "image", name, attachmentId: id });
        else if (isFileAttachment(attachment)) put({ key, kind: "attachment", name, attachment });
      }
    } else if (item.type === "file_change" && item.status === "completed") {
      if (item.changes === undefined) applyFile(item.operation, item.fileName);
      else
        for (const change of item.changes) applyFile(change.operation, change.path, change.oldPath);
    }
  }
  return [...outputs.values()].reverse();
}

export interface ThreadConnector {
  readonly name: string;
  readonly icon: string | undefined;
  /**
   * `sign-in`: a person has to sign in. `failed`: the agent could not start it. `ready`: nothing
   * is known to be wrong.
   */
  readonly state: "ready" | "sign-in" | "failed";
  /** The agent session whose own sign-in fixes it. */
  readonly signIn: McpStartupFailure["signIn"];
  /** The app's gateway can sign it in; `projectId` when the project defines the server. */
  readonly gateway: { readonly projectId: ProjectId | undefined } | null;
}

/** The MCP servers a chat's agent loads, those that need a person first. */
export function threadConnectors(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "mcpStartupFailures">>;
  readonly tools: Pick<AgentToolsList, "mcpServers"> | null;
  /** The environment's gateway and the project's own, when read. */
  readonly gateways: ReadonlyArray<{
    readonly projectId: ProjectId | undefined;
    readonly value: McpGatewayServers;
  }>;
}): ReadonlyArray<ThreadConnector> {
  const failures = new Map(
    (
      input.providers.find((provider) => provider.instanceId === input.providerInstanceId)
        ?.mcpStartupFailures ?? []
    )
      .filter(
        (failure) =>
          (failure.projectId === null || failure.projectId === input.projectId) &&
          !isAgentMcpServerOff(input.settings, failure.name),
      )
      .map((failure) => [failure.name, failure] as const),
  );
  const gatewayServer = (name: string, project: boolean) => {
    for (const { projectId, value } of input.gateways) {
      if ((projectId !== undefined) !== project) continue;
      const server = value.servers.find((candidate) => candidate.name === name);
      if (server !== undefined) return { server, projectId, enabled: value.enabled };
    }
    return null;
  };
  const known = (input.tools?.mcpServers ?? []).filter((server) => server.enabled);
  const names = new Map(
    known.map((server) => [server.name as string, server.definedBy === "project"]),
  );
  for (const failure of failures.values()) {
    if (!names.has(failure.name)) names.set(failure.name, failure.definedBy === "project");
  }
  const connectors = [...names].map(([name, project]): ThreadConnector => {
    const failure = failures.get(name);
    const listed = gatewayServer(name, project);
    const signedOut =
      listed !== null &&
      listed.enabled &&
      listed.server.unavailable === undefined &&
      (listed.server.signIn satisfies McpGatewayServer["signIn"]) === "signed-out";
    return {
      name,
      icon: listed?.server.icon,
      state:
        signedOut || failure?.signIn !== undefined
          ? "sign-in"
          : failure !== undefined
            ? "failed"
            : "ready",
      signIn: failure?.signIn,
      gateway: signedOut ? { projectId: listed.projectId } : null,
    };
  });
  const rank = { "sign-in": 0, failed: 1, ready: 2 } as const;
  return connectors.sort(
    (left, right) => rank[left.state] - rank[right.state] || left.name.localeCompare(right.name),
  );
}

export interface ThreadBackgroundRow {
  readonly key: string;
  readonly kind: "agent" | "workflow" | "command" | "monitor" | "task";
  /** 0 for the chat's own helpers; deeper helpers nest under them. */
  readonly depth: number;
  /** Null when the work has no name of its own. */
  readonly title: string | null;
  readonly startedAt: string | null;
  readonly waiting: boolean;
  /** Null when nothing can stop this row alone. */
  readonly stop: JobStopTarget | null;
  /** The helper's own chat. */
  readonly thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null;
}

export interface ThreadBackgroundWork {
  readonly running: ReadonlyArray<ThreadBackgroundRow>;
  readonly finished: number;
  readonly failed: number;
  readonly stopped: number;
  /** What "Stop all" sends: this chat's helpers and its own background work, nothing else. */
  readonly stopAll: ReturnType<typeof planJobStop>;
}

const iso = (value: DateTime.Utc | null | undefined) => (value ? DateTime.formatIso(value) : null);

export function threadBackgroundWork(input: {
  readonly job: JobTree;
  readonly rows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly turnItems: ReadonlyArray<ThreadStructureTurnItem>;
  /** While a reply runs, stopping the chat ends the reply and not its background work. */
  readonly replyRuns: boolean;
}): ThreadBackgroundWork {
  const { job } = input;
  const running: ThreadBackgroundRow[] = [];
  const listed = new Set<string>();
  for (const row of input.rows) {
    const threadId = rowThreadId(row);
    if (threadId !== null) listed.add(threadId);
    for (const id of [row.subagent?.id, row.subagent?.nativeTaskRef?.nativeId]) {
      if (id) listed.add(id);
    }
    if (!row.active) continue;
    const title =
      row.workflowGroup?.workflow.workflowName ?? row.subagent?.title ?? row.childShell?.title;
    running.push({
      key: row.key,
      kind: row.workflowGroup === null ? "agent" : "workflow",
      depth: row.depth,
      title: title ? formatSubagentDisplayTitle(title) : null,
      startedAt: iso(row.startedAt),
      waiting: row.status === "waiting",
      stop:
        row.stopTarget === null
          ? null
          : { ...row.stopTarget, environmentId: job.root.environmentId },
      thread:
        row.childThreadId === null
          ? null
          : { environmentId: job.root.environmentId, threadId: row.childThreadId },
    });
  }
  // Helpers the chat's own records leave out, such as those on a linked computer.
  for (const node of job.nodes) {
    if (listed.has(node.thread.id)) continue;
    listed.add(node.thread.id);
    if (node.state !== "running" && node.state !== "waiting") continue;
    const own = planJobStop({ root: job.root, nodes: [node] }).targets[0] ?? null;
    running.push({
      key: `thread:${node.thread.environmentId}:${node.thread.id}`,
      kind: "agent",
      depth: Math.max(0, node.depth - 1),
      title: formatSubagentDisplayTitle(node.thread.title),
      startedAt: node.startedAt,
      waiting: node.state === "waiting",
      stop: own,
      thread: { environmentId: node.thread.environmentId, threadId: node.thread.id },
    });
  }
  const { finished, stopped, failed } = jobOutcomeCounts(job.nodes, input.rows);

  const own = input.tasks.filter(
    (task) =>
      !isPullRequestWatchTask(task) &&
      task.endedSubagent !== true &&
      !(
        task.kind === "subagent" &&
        (listed.has(task.taskId) ||
          (task.childThreadId !== undefined && listed.has(task.childThreadId)))
      ),
  );
  const chatStop: JobStopTarget = {
    kind: "thread",
    environmentId: job.root.environmentId,
    input: { threadId: job.root.threadId },
  };
  // One stop ends the chat's own background work and its helpers with it, so a row offers it only
  // when that row is all there is. A helper can be back at work after its row ended.
  const onlyWork =
    !input.replyRuns &&
    input.tasks.length === 1 &&
    running.length === 0 &&
    !job.nodes.some(isJobNodeWorking);
  for (const task of own) {
    const nativeId = task.nativeItemId ?? task.taskId;
    const item = input.turnItems.findLast((candidate) =>
      task.itemId === undefined
        ? candidate.id === nativeId || candidate.nativeItemRef?.nativeId === nativeId
        : candidate.id === task.itemId,
    );
    const text =
      task.description?.trim() ||
      task.command?.trim() ||
      (item?.type === "command_execution" ? item.input.trim() : "");
    running.push({
      key: `task:${task.taskId}`,
      kind:
        task.kind === "subagent"
          ? "agent"
          : task.kind === "command" || task.kind === "monitor"
            ? task.kind
            : "task",
      depth: 0,
      title: text ? (task.kind === "subagent" ? text : commandDisplayText(text)) : null,
      startedAt: iso(item?.startedAt),
      waiting: task.awaited === true,
      stop: onlyWork ? chatStop : null,
      thread:
        task.kind === "subagent" && task.childThreadId !== undefined
          ? { environmentId: job.root.environmentId, threadId: task.childThreadId }
          : null,
    });
  }

  const plan = planJobStop(job, input.rows);
  return {
    running,
    finished,
    failed,
    stopped,
    stopAll:
      own.length === 0
        ? plan
        : input.replyRuns
          ? { ...plan, unstoppable: plan.unstoppable + own.length }
          : { ...plan, targets: [...plan.targets, chatStop] },
  };
}
