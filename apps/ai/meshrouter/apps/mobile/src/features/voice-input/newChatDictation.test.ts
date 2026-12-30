import { expect, it } from "vite-plus/test";

import { claimNewChatIntent, setNewChatIntent } from "../../state/new-chat-intent";
import { startNewChatDictation } from "./newChatDictation";

function openComposer(requestId: string | undefined) {
  let starts = 0;
  return {
    starts: () => starts,
    show: (draftKey: string | null, isAvailable = true) =>
      startNewChatDictation({ requestId, draftKey, isAvailable, start: () => (starts += 1) }),
  };
}

function tapMic(requestId: string) {
  setNewChatIntent("dictation");
  claimNewChatIntent(requestId);
}

it("starts dictation once the new chat has a draft, and never again", () => {
  const composer = openComposer("chat-1");
  tapMic("chat-1");
  composer.show(null);
  expect(composer.starts()).toBe(0);
  composer.show("draft-1");
  expect(composer.starts()).toBe(1);
  composer.show("draft-1");
  composer.show("draft-2");
  expect(composer.starts()).toBe(1);

  const next = openComposer("chat-2");
  next.show("draft-3");
  expect(next.starts()).toBe(0);
});

it("stays silent in every other draft after the project picker was left", () => {
  tapMic("chat-1");
  // The picker opened for chat-1 and was closed; no draft ever got that id.
  const savedDraft = openComposer(undefined);
  savedDraft.show("draft-1");
  const newChatInProject = openComposer("chat-2");
  newChatInProject.show("draft-2");
  claimNewChatIntent("chat-3");
  const newChat = openComposer("chat-3");
  newChat.show("draft-3");
  expect([savedDraft.starts(), newChatInProject.starts(), newChat.starts()]).toEqual([0, 0, 0]);
});

it("stays silent when dictation is not available, also once it becomes so", () => {
  const composer = openComposer("chat-1");
  tapMic("chat-1");
  composer.show("draft-1", false);
  composer.show("draft-1", true);
  expect(composer.starts()).toBe(0);
});
