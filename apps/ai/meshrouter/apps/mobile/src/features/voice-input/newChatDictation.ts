import { takeNewChatIntent } from "../../state/new-chat-intent";

export interface NewChatDictationInput {
  /** Null until the new chat has its own draft: words spoken before that would have no home. */
  readonly draftKey: string | null;
  readonly isAvailable: boolean;
  readonly start: () => void;
}

/** Starts dictation if the new chat was opened with the mic. Reading the intent uses it up. */
export function startNewChatDictation(input: NewChatDictationInput): void {
  if (input.draftKey === null) return;
  if (takeNewChatIntent() === "dictation" && input.isAvailable) input.start();
}
