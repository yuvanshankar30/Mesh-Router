import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { shownThreadTitle } from "./shownThreadTitle";

it("calls a chat without a title a new chat, and leaves every other title alone", () => {
  expect(shownThreadTitle("New thread", mSource)).toBe("New chat");
  expect(shownThreadTitle("New thread pool", mSource)).toBe("New thread pool");
});
