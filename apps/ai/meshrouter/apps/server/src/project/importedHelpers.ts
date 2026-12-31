import {
  EventId,
  NodeId,
  type ProviderThreadId,
  type ThreadId,
} from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Subagent,
} from "@meshrouter/contracts/orchestrationV2";
import type * as IdAllocator from "@meshrouter/provider-core/server/IdAllocator";
import {
  makeSubagentChildThread,
  makeSubagentConversationArtifacts,
  subagentThreadTitle,
} from "@meshrouter/provider-core/server/subagentProjection";
import * as DateTime from "effect/DateTime";

import {
  CLAUDE_PROVIDER,
  deriveClaudeSubagentIds,
} from "../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import type { AgentSessionHelper } from "./AgentSessionScanner.ts";

type Events = ReadonlyArray<OrchestrationV2DomainEvent>;

interface ImportedMessage {
  readonly at: DateTime.Utc;
  readonly text: string;
  readonly events: Events;
}

export interface ImportedHelper {
  readonly threadId: ThreadId;
  /** The chat that lists it: the imported one, or another helper's. */
  readonly parentThreadId: ThreadId;
  readonly startedAt: DateTime.Utc;
  readonly created: OrchestrationV2DomainEvent;
  readonly subagent: OrchestrationV2Subagent;
  readonly messages: ReadonlyArray<ImportedMessage>;
  /** How it ended, and its row in the parent's chat. */
  readonly ended: Events;
}

/** A helper's chat with those it started inside, then its row in the chat that started it. */
export function importedHelperEvents(
  helper: ImportedHelper,
  helpers: ReadonlyArray<ImportedHelper>,
): Events {
  return [
    helper.created,
    ...withImportedHelpers(helper.threadId, helper.messages, helpers),
    ...helper.ended,
  ];
}

/** What a later read of its transcript changes in the chat of a helper that is already imported. */
export function importedHelperChanges(
  helper: ImportedHelper,
  stored: {
    readonly thread: OrchestrationV2AppThread;
    readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
    readonly subagent: OrchestrationV2Subagent | undefined;
  },
): Events {
  const { subagent } = helper;
  const messages = helper.messages.filter(
    ({ text }, index) => stored.messages[index]?.text !== text,
  );
  if (
    stored.thread.deletedAt !== null ||
    stored.messages.length > helper.messages.length ||
    (messages.length === 0 &&
      stored.subagent?.status === subagent.status &&
      stored.subagent.result === subagent.result)
  ) {
    return [];
  }
  return [
    {
      ...helper.created,
      type: "thread.metadata-updated",
      occurredAt: subagent.updatedAt,
      payload: {
        ...stored.thread,
        modelSelection: {
          ...stored.thread.modelSelection,
          model: subagent.model ?? stored.thread.modelSelection.model,
        },
        updatedAt: subagent.updatedAt,
      },
    },
    ...messages.flatMap(({ events }) => events),
    ...helper.ended,
  ];
}

/** Rows keep the order they are written in, so a helper goes after what was said before it. */
export function withImportedHelpers(
  threadId: ThreadId,
  messages: ReadonlyArray<Pick<ImportedMessage, "at" | "events">>,
  helpers: ReadonlyArray<ImportedHelper>,
): Events {
  const waiting = helpers
    .filter((helper) => helper.parentThreadId === threadId)
    .sort((left, right) => DateTime.Order(left.startedAt, right.startedAt));
  const startedBefore = (at: DateTime.Utc | null) => {
    const next = waiting.findIndex(
      ({ startedAt }) => at !== null && !DateTime.isLessThan(startedAt, at),
    );
    return waiting
      .splice(0, next === -1 ? waiting.length : next)
      .flatMap((helper) => importedHelperEvents(helper, helpers));
  };
  return [
    ...messages.flatMap(({ at, events }) => [...startedBefore(at), ...events]),
    ...startedBefore(null),
  ];
}

/**
 * The finished helpers of an imported Claude Code session. Their ids are the ones a
 * live session gives them, so a helper that the resumed session wakes continues its own row.
 */
export function importedHelpers(input: {
  readonly prefix: string;
  readonly derive: IdAllocator.IdAllocatorV2["Service"]["derive"];
  readonly thread: OrchestrationV2AppThread;
  readonly providerThreadId: ProviderThreadId;
  readonly helpers: ReadonlyArray<AgentSessionHelper>;
}): ReadonlyArray<ImportedHelper> {
  const { derive, prefix } = input;
  const instanceId = input.thread.providerInstanceId;
  const known = new Set(input.helpers.map((helper) => helper.id));
  const childThreads = new Map<string, OrchestrationV2AppThread>();
  const imported: Array<ImportedHelper> = [];
  let waiting = [...input.helpers];
  while (waiting.length > 0) {
    const ready = waiting.filter(
      ({ parentId }) => parentId === null || !known.has(parentId) || childThreads.has(parentId),
    );
    // Helpers that name each other as their parent are listed in the chat itself.
    const batch = ready.length > 0 ? ready : waiting;
    for (const helper of batch) {
      const parentThread =
        (helper.parentId === null ? undefined : childThreads.get(helper.parentId)) ?? input.thread;
      const ids = deriveClaudeSubagentIds(derive, input.providerThreadId, helper.id);
      const prompt = helper.messages[0]?.text ?? "";
      const last = helper.messages.at(-1);
      const result = last?.role === "assistant" && !helper.unfinished ? last.text : null;
      const status =
        result === null
          ? ("interrupted" as const)
          : helper.failed
            ? ("failed" as const)
            : ("completed" as const);
      const model = helper.model ?? parentThread.modelSelection.model;
      const startedAt = DateTime.makeUnsafe(helper.messages[0]?.createdAt ?? helper.updatedAt);
      const completedAt = DateTime.makeUnsafe(helper.updatedAt);
      const nativeRef = {
        driver: CLAUDE_PROVIDER,
        nativeId: helper.id,
        strength: "strong" as const,
      };
      const childThread = {
        ...makeSubagentChildThread({
          parentThread,
          childThreadId: ids.childThreadId,
          parentNodeId: ids.nodeId,
          activeProviderThreadId: null,
          providerInstanceId: instanceId,
          modelSelection: { instanceId, model },
          title: subagentThreadTitle({
            parentTitle: parentThread.title,
            title: helper.title,
            prompt,
            ordinal: imported.length + 1,
          }),
          now: startedAt,
          createdBy: "agent",
          creationSource: "provider",
        }),
        updatedAt: completedAt,
      };
      childThreads.set(helper.id, childThread);
      const subagent: OrchestrationV2Subagent = {
        id: ids.nodeId,
        threadId: parentThread.id,
        runId: null,
        parentNodeId: NodeId.make(`${prefix}:node:${parentThread.id}`),
        origin: "provider_native",
        createdBy: "agent",
        driver: CLAUDE_PROVIDER,
        providerInstanceId: instanceId,
        providerThreadId: null,
        childThreadId: ids.childThreadId,
        nativeTaskRef: nativeRef,
        prompt,
        title: childThread.title,
        ...(helper.agentType === null ? {} : { agentType: helper.agentType }),
        model,
        status,
        result,
        startedAt,
        completedAt,
        updatedAt: completedAt,
      };
      const eventId = (kind: string) =>
        EventId.make(`${prefix}:helper:${ids.childThreadId}:${kind}`);
      const messages = helper.messages.map((message, index): ImportedMessage => {
        const nativeItemId = `task:${helper.id}:import:${index}`;
        const at = DateTime.makeUnsafe(message.createdAt);
        const item = { driver: CLAUDE_PROVIDER, nativeItemId };
        const artifacts = makeSubagentConversationArtifacts({
          messageId: derive.messageFromProviderItem(item),
          turnItemId: derive.turnItemFromProviderItem(item),
          threadId: ids.childThreadId,
          ...(message.role === "user" ? { senderThreadId: parentThread.id } : {}),
          rootNodeId: ids.childRootNodeId,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: { driver: CLAUDE_PROVIDER, nativeId: nativeItemId, strength: "strong" },
          role: message.role,
          text: message.text,
          ordinal: index + 1,
          now: at,
        });
        return {
          at,
          text: message.text,
          events: [
            {
              id: eventId(`message:${index}`),
              type: "message.updated",
              threadId: ids.childThreadId,
              occurredAt: at,
              payload: artifacts.message,
            },
            {
              id: eventId(`turn-item:${index}`),
              type: "turn-item.updated",
              threadId: ids.childThreadId,
              occurredAt: at,
              payload: artifacts.turnItem,
            },
          ],
        };
      });
      imported.push({
        threadId: ids.childThreadId,
        parentThreadId: parentThread.id,
        startedAt,
        created: {
          id: eventId("created"),
          type: "thread.created",
          threadId: ids.childThreadId,
          providerInstanceId: instanceId,
          occurredAt: startedAt,
          payload: childThread,
        },
        subagent,
        messages,
        ended: [
          // Clients read a provider's own helper's state from its chat's root node.
          {
            id: eventId("root"),
            type: "node.updated",
            threadId: ids.childThreadId,
            occurredAt: completedAt,
            payload: {
              id: ids.childRootNodeId,
              threadId: ids.childThreadId,
              runId: null,
              parentNodeId: null,
              rootNodeId: ids.childRootNodeId,
              kind: "root_turn",
              status,
              countsForRun: false,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: nativeRef,
              runtimeRequestId: null,
              checkpointScopeId: null,
              startedAt,
              completedAt,
            },
          },
          {
            id: eventId("subagent"),
            type: "subagent.updated",
            threadId: parentThread.id,
            occurredAt: completedAt,
            payload: subagent,
          },
          {
            id: eventId("row"),
            type: "turn-item.updated",
            threadId: parentThread.id,
            occurredAt: completedAt,
            payload: {
              id: ids.turnItemId,
              threadId: parentThread.id,
              runId: null,
              nodeId: ids.nodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: nativeRef,
              parentItemId: null,
              ordinal: 0,
              status,
              title: childThread.title,
              startedAt,
              completedAt,
              updatedAt: completedAt,
              type: "subagent",
              subagentId: ids.nodeId,
              origin: "provider_native",
              driver: CLAUDE_PROVIDER,
              providerInstanceId: instanceId,
              childThreadId: ids.childThreadId,
              prompt,
              result,
            },
          },
        ],
      });
    }
    const done = new Set(batch);
    waiting = waiting.filter((helper) => !done.has(helper));
  }
  return imported;
}
