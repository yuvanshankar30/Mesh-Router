import { CommandId } from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2AccountOffer,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@meshrouter/contracts/orchestrationV2";
import type * as IdAllocator from "@meshrouter/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as EventSink from "../orchestration-v2/EventSink.ts";

/**
 * Shows the chat that a task was not started because its account is full, with the accounts the
 * person can pick instead. Asking again for the same task in one run updates its one notice.
 * The text names no account: linked computers read it, and a name is often an email address.
 */
export const writeAccountOfferNotice = Effect.fn("writeAccountOfferNotice")(function* (input: {
  readonly eventSink: EventSink.EventSinkV2["Service"];
  readonly ids: IdAllocator.IdAllocatorV2["Service"];
  readonly run: OrchestrationV2Run;
  readonly offer: OrchestrationV2AccountOffer;
}) {
  const { eventSink, ids, run, offer } = input;
  const signal = `account-offer:${offer.requestId}`;
  const commandId = CommandId.make(`command:account-offer:${run.id}:${offer.requestId}`);
  const now = yield* DateTime.now;
  yield* eventSink.write({
    events: [
      {
        id: yield* ids.allocate.event({ threadId: run.threadId, commandId }),
        type: "turn-item.updated",
        threadId: run.threadId,
        runId: run.id,
        ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        payload: {
          id: ids.derive.runSignalTurnItem({ runId: run.id, signal }),
          threadId: run.threadId,
          runId: run.id,
          nodeId: run.rootNodeId,
          providerThreadId: run.providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          // EventSink allocates the real position.
          ordinal: 0,
          status: "completed",
          title: "Account is full",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "system_notice",
          message: "A task was not started because this chat's account is full.",
          accountOffer: offer,
        },
      },
    ],
  });
});

/** Takes the choice off each notice whose task has started since. */
export const closeAccountOffers = Effect.fn("closeAccountOffers")(function* (input: {
  readonly eventSink: EventSink.EventSinkV2["Service"];
  readonly ids: IdAllocator.IdAllocatorV2["Service"];
  readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly requestIds: ReadonlyArray<string>;
}) {
  const { eventSink, ids, items, requestIds } = input;
  const now = yield* DateTime.now;
  for (const item of items) {
    if (item.type !== "system_notice" || item.accountOffer === undefined || item.runId === null) {
      continue;
    }
    const { accountOffer } = item;
    if (accountOffer.started === true || !requestIds.includes(accountOffer.requestId)) continue;
    const commandId = CommandId.make(`command:account-offer-closed:${item.id}`);
    yield* eventSink.write({
      events: [
        {
          id: yield* ids.allocate.event({ threadId: item.threadId, commandId }),
          type: "turn-item.updated",
          threadId: item.threadId,
          runId: item.runId,
          ...(item.nodeId === null ? {} : { nodeId: item.nodeId }),
          occurredAt: now,
          payload: {
            ...item,
            message: "The task that was waiting for another account has started.",
            updatedAt: now,
            accountOffer: { ...accountOffer, others: [], started: true },
          },
        },
      ],
    });
  }
});
