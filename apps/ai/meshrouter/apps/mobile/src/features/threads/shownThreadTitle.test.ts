import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { shownThreadTitle } from "./shownThreadTitle";

it("calls a chat without a title a new chat, and leaves every other title alone", () => {
  expect(shownThreadTitle("New thread", mSource)).toBe("New chat");
  expect(shownThreadTitle("New thread pool", mSource)).toBe("New thread pool");
});

it("knows the stored placeholder in the phone's own language", () => {
  const words = new Map([
    ["New thread", "Hilo nuevo"],
    ["New chat", "Chat nuevo"],
  ]);
  const spanish = ((message: Parameters<typeof mSource>[0]) =>
    words.get(String(mSource(message)))) as typeof mSource;
  expect(shownThreadTitle("Hilo nuevo", spanish)).toBe("Chat nuevo");
  expect(shownThreadTitle("New thread", spanish)).toBe("Chat nuevo");
  expect(shownThreadTitle("Hilo", spanish)).toBe("Hilo");
});
