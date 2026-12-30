import { expect, it, vi } from "vite-plus/test";

import { setNewChatIntent, takeNewChatIntent } from "./new-chat-intent";

it("hands the intent over once", () => {
  expect(takeNewChatIntent()).toBeNull();
  setNewChatIntent("dictation");
  expect(takeNewChatIntent()).toBe("dictation");
  expect(takeNewChatIntent()).toBeNull();
});

it("drops an intent nobody took for a minute", () => {
  using now = vi.spyOn(Date, "now").mockReturnValue(0);
  setNewChatIntent("dictation");
  now.mockReturnValue(59_999);
  expect(takeNewChatIntent()).toBe("dictation");
  now.mockReturnValue(0);
  setNewChatIntent("dictation");
  now.mockReturnValue(60_000);
  expect(takeNewChatIntent()).toBeNull();
});
