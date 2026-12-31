import type { OrchestrationV2TurnItem } from "@meshrouter/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { mcpSignInNotices, threadOutputs } from "./threadDetails";

const rows = (...items: object[]) =>
  items.map((item) => ({ item: item as unknown as OrchestrationV2TurnItem }));

const change = (path: string, operation = "edit", extra: object = {}) => ({
  type: "file_change",
  status: "completed",
  fileName: path,
  changes: [{ operation, path, ...extra }],
});

describe("threadOutputs", () => {
  it("lists written and sent files newest first, each once", () => {
    const outputs = threadOutputs(
      rows(
        change("a.ts", "create"),
        {
          type: "assistant_message",
          attachments: [{ type: "image", id: "shot", name: "shot.png" }],
        },
        change("b.ts"),
        change("a.ts"),
      ),
    );
    expect(outputs.map((output) => output.key)).toEqual(["a.ts", "b.ts", "shot"]);
  });

  it("drops deleted files, old names of moved ones and failed writes", () => {
    const outputs = threadOutputs(
      rows(
        change("gone.ts", "create"),
        change("old.ts", "create"),
        { type: "file_change", status: "failed", fileName: "never.ts" },
        change("gone.ts", "delete"),
        change("new.ts", "move", { oldPath: "old.ts" }),
      ),
    );
    expect(outputs.map((output) => output.key)).toEqual(["new.ts"]);
  });
});

describe("mcpSignInNotices", () => {
  const notice = (server: string, providerThreadId: string, at: string) => ({
    type: "system_notice",
    mcpSignIn: { server },
    threadId: "thread",
    providerThreadId,
    updatedAt: DateTime.makeUnsafe(at),
  });

  it("keeps the newest notice per server of the current session", () => {
    const notices = mcpSignInNotices(
      rows(
        notice("mail", "current", "2026-01-01T00:00:00Z"),
        notice("mail", "current", "2026-01-02T00:00:00Z"),
        notice("docs", "previous", "2026-01-03T00:00:00Z"),
      ),
      "current" as never,
    );
    expect(notices.map((entry) => [entry.server, entry.noticeAt])).toEqual([
      ["mail", Date.parse("2026-01-02T00:00:00Z")],
    ]);
  });
});
