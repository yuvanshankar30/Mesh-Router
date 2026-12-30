import { describe, expect, it } from "@effect/vitest";

import { resolveThreadLineChanges } from "./threadLineChanges.ts";

const pullRequest = { additions: 310, deletions: 24 };
const chat = { additions: 31, deletions: 4 };
const nothing = { additions: 0, deletions: 0 };

describe("resolveThreadLineChanges", () => {
  it.each([
    ["the pull request wins", pullRequest, chat, { ...pullRequest, source: "pull-request" }],
    ["no pull request numbers", null, chat, { ...chat, source: "chat" }],
    ["an empty pull request", nothing, chat, { ...chat, source: "chat" }],
    [
      "one side only",
      null,
      { additions: 0, deletions: 4 },
      { ...nothing, deletions: 4, source: "chat" },
    ],
    ["a chat that changed nothing", null, nothing, null],
    ["a chat with no known changes", null, null, null],
    ["an older server", undefined, undefined, null],
  ] as const)("%s", (_name, pr, changes, expected) => {
    expect(resolveThreadLineChanges({ pullRequest: pr, thread: { changes } })).toEqual(expected);
  });
});
