import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-list";
import { describe, expect, it } from "vite-plus/test";

import { canStopThreadFromList } from "./threadRowStop";

const STATUSES: ReadonlyArray<ThreadListStatus> = [
  "connecting",
  "reconnecting",
  "offline",
  "approval",
  "input",
  "action",
  "request",
  "preparing",
  "working",
  "waiting",
  "failed",
  "limited",
  "ready",
];

describe("canStopThreadFromList", () => {
  it("offers Stop only for working and preparing chats", () => {
    expect(STATUSES.filter((status) => canStopThreadFromList(status, true))).toEqual([
      "preparing",
      "working",
    ]);
  });

  it("offers Stop only when the viewer may operate the thread", () => {
    expect(STATUSES.filter((status) => canStopThreadFromList(status, false))).toEqual([]);
  });
});
