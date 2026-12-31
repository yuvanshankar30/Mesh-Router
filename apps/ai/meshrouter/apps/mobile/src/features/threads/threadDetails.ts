import type {
  ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
} from "@meshrouter/contracts/chatAttachment";
import type { ThreadStructureVisibleTurnItem } from "@meshrouter/client-runtime/state/models";
import type { ProviderThreadId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

/** What the chat details sheet reads from the thread's items. No React. */

type Items = ReadonlyArray<{ readonly item: ThreadStructureVisibleTurnItem["item"] }>;

export type ThreadOutput =
  | { readonly kind: "file"; readonly key: string; readonly path: string }
  | {
      readonly kind: "attachment";
      readonly key: string;
      readonly attachment: ChatImageAttachment | ChatFileAttachment;
    };

const isOpenable = (
  attachment: ChatAttachment,
): attachment is ChatImageAttachment | ChatFileAttachment =>
  attachment.type === "image" || attachment.type === "file";

/** Files the chat wrote and files it sent, newest first, each once. A deleted file is left out. */
export function threadOutputs(items: Items): ReadonlyArray<ThreadOutput> {
  const outputs: ThreadOutput[] = [];
  const seen = new Set<string>();
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const { item } = items[index]!;
    if (item.type === "file_change" && item.status === "completed") {
      const changes = item.changes ?? [
        { operation: item.operation ?? "edit", path: item.fileName, oldPath: undefined },
      ];
      for (let at = changes.length - 1; at >= 0; at -= 1) {
        const { operation, path, oldPath } = changes[at]!;
        if (!seen.has(path)) {
          seen.add(path);
          if (operation !== "delete") outputs.push({ kind: "file", key: path, path });
        }
        // The name a file moved from no longer opens.
        if (oldPath !== undefined) seen.add(oldPath);
      }
    } else if (item.type === "assistant_message") {
      // A copy first: Hermes has no `toReversed`.
      for (const attachment of [...(item.attachments ?? [])].reverse()) {
        // A newer server's attachment type has nothing here that opens it.
        if (!isOpenable(attachment) || seen.has(attachment.id)) continue;
        seen.add(attachment.id);
        outputs.push({ kind: "attachment", key: attachment.id, attachment });
      }
    }
  }
  return outputs;
}

export interface McpSignInNotice {
  readonly server: string;
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly noticeAt: number;
}

/** The latest sign-in notice of each server for the thread's current agent session. */
export function mcpSignInNotices(
  items: Items,
  providerThreadId: ProviderThreadId | null,
): ReadonlyArray<McpSignInNotice> {
  const byServer = new Map<string, McpSignInNotice>();
  for (const { item } of items) {
    if (item.type !== "system_notice" || item.mcpSignIn === undefined) continue;
    if (item.providerThreadId === null || item.providerThreadId !== providerThreadId) continue;
    byServer.set(item.mcpSignIn.server, {
      server: item.mcpSignIn.server,
      threadId: item.threadId,
      providerThreadId: item.providerThreadId,
      noticeAt: DateTime.toEpochMillis(item.updatedAt),
    });
  }
  return [...byServer.values()];
}
