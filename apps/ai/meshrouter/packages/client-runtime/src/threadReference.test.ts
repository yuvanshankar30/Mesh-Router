import { OLD_CONTEXT_LINK } from "@meshrouter/contracts/legacyNames";
import { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import type { ThreadPullRequestLink } from "@meshrouter/contracts/threadPullRequest";
import {
  decodeComposerContextFragment,
  encodeComposerContextFragment,
} from "@meshrouter/shared/composerContextClipboard";
import { threadLinkContextReferences } from "@meshrouter/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadReferenceCopyTarget } from "./threadReference.ts";

const thread = {
  threadRef: { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("thread-1") },
  title: "Fix the login flow",
};

const crossRepositoryPullRequest: ThreadPullRequestLink = {
  host: "github.com",
  repository: "other/repo",
  number: 42,
  url: "https://github.com/other/repo/pull/42",
  source: "manual",
  linkedAt: "2026-01-01T00:00:00.000Z",
  snapshot: null,
  stack: null,
};

describe("resolveThreadReferenceCopyTarget", () => {
  it("prefers the open panel pull request over the thread pull request", () => {
    expect(
      resolveThreadReferenceCopyTarget({
        ...thread,
        openPanelPullRequestUrl: "https://github.com/meshrouter/pr/14",
        pullRequests: [crossRepositoryPullRequest],
        linkedPullRequestUrl: "https://github.com/meshrouter/pr/12",
      }),
    ).toMatchObject({
      kind: "pull-request",
      value: "https://github.com/meshrouter/pr/14",
      successTitle: "PR link copied",
    });
  });

  it("names a chat without a title as a new chat and keeps its stored title in the chip", () => {
    const target = resolveThreadReferenceCopyTarget({ ...thread, title: "New thread" });
    expect(target?.description).toBe("New chat");
    expect(target?.fragment?.records[0]).toMatchObject({ title: "New thread" });
  });

  it("copies a thread chip that pastes back as the same thread on its machine", () => {
    const target = resolveThreadReferenceCopyTarget({ ...thread, linkedPullRequestUrl: null });

    expect(target).toMatchObject({
      kind: "thread",
      description: "Fix the login flow",
      successTitle: "Chat copied",
    });
    const pasted = decodeComposerContextFragment(encodeComposerContextFragment(target!.fragment!));
    expect(pasted).toEqual({
      version: 1,
      source: { environmentId: "env-1" },
      records: [
        expect.objectContaining({
          kind: "thread",
          environmentId: "env-1",
          threadId: "thread-1",
          title: "Fix the login flow",
        }),
      ],
    });
    // The plain text opens the thread anywhere and pastes back as the copied record's chip.
    expect(target!.value).toBe("https://meshrouter.example.com/threads/env-1/thread-1");
    expect(threadLinkContextReferences(target!.value, pasted!.records, () => undefined)).toEqual({
      text: `[Fix the login flow](${OLD_CONTEXT_LINK}://v1/thread/${pasted!.records[0]!.contextId})`,
      records: pasted!.records,
    });
  });
});
