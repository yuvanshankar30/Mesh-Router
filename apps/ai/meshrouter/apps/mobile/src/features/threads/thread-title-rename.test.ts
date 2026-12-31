import { expect, it } from "vite-plus/test";

import { resolveThreadTitleRename } from "./thread-title-rename";

it("keeps the stored placeholder when the box is saved unchanged", () => {
  const untitled = { originalTitle: "New thread", shownTitle: "New chat" };
  expect(resolveThreadTitleRename({ title: "New chat ", ...untitled })).toEqual({ action: "noop" });
  expect(resolveThreadTitleRename({ title: "Fix the build", ...untitled })).toEqual({
    action: "rename",
    title: "Fix the build",
  });
  expect(resolveThreadTitleRename({ title: " ", ...untitled })).toEqual({ action: "reject-empty" });
});
