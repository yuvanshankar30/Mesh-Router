import { takeNewChatIntent } from "../../state/new-chat-intent";

export interface NewChatDictationInput {
  /** The new chat's id from its route; a saved draft opened again has none. */
  readonly requestId: string | undefined;
  /** Null until the new chat has its own draft: words spoken before that would have no home. */
  readonly draftKey: string | null;
  readonly isAvailable: boolean;
  readonly start: () => void;
}

/** Starts dictation if the new chat was opened with the mic. Reading the intent uses it up. */
export function startNewChatDictation(input: NewChatDictationInput): void {
  if (input.requestId === undefined || input.draftKey === null) return;
  if (takeNewChatIntent(input.requestId) === "dictation" && input.isAvailable) input.start();
}
