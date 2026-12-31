import { expect, it, vi } from "vite-plus/test";

import { claimNewChatIntent, setNewChatIntent, takeNewChatIntent } from "./new-chat-intent";

function openWithMic(requestId: string) {
  setNewChatIntent("dictation");
  claimNewChatIntent(requestId);
}

it("hands the intent over once, and only to the new chat it was set for", () => {
  expect(takeNewChatIntent("chat-1")).toBeNull();
  openWithMic("chat-1");
  expect(takeNewChatIntent("chat-2")).toBeNull();
  expect(takeNewChatIntent("chat-1")).toBe("dictation");
  expect(takeNewChatIntent("chat-1")).toBeNull();
});

it("gives nobody an intent that no new chat was opened for", () => {
  setNewChatIntent("dictation");
  expect(takeNewChatIntent("chat-1")).toBeNull();
  claimNewChatIntent("chat-2");
  expect(takeNewChatIntent("chat-2")).toBe("dictation");
});

it("drops the intent of an abandoned new chat when the next one opens without it", () => {
  openWithMic("chat-1");
  claimNewChatIntent("chat-2");
  expect(takeNewChatIntent("chat-2")).toBeNull();
  expect(takeNewChatIntent("chat-1")).toBeNull();
});

it("drops an intent nobody took for a minute", () => {
  using now = vi.spyOn(Date, "now").mockReturnValue(0);
  openWithMic("chat-1");
  now.mockReturnValue(59_999);
  expect(takeNewChatIntent("chat-1")).toBe("dictation");
  now.mockReturnValue(0);
  openWithMic("chat-2");
  now.mockReturnValue(60_000);
  expect(takeNewChatIntent("chat-2")).toBeNull();
});
