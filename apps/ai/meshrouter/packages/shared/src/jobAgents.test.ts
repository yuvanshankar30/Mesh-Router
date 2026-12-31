import { describe, expect, it } from "vite-plus/test";

import { isRunning, jobAgents, type JobThread } from "./jobAgents.ts";

const thread = (id: string, more: Partial<JobThread> = {}): JobThread => ({
  id,
  status: "running",
  latestRunId: `run:${id}`,
  archivedAt: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
  ...more,
});
const agent = (id: string, parent: string, more: Partial<JobThread> = {}) =>
  thread(id, {
    lineage: { parentThreadId: parent, relationshipToParent: "subagent", rootThreadId: "chat" },
    ...more,
  });
const job = (pc: JobThread[], mac: JobThread[] = []) =>
  jobAgents(
    { computer: "pc", thread: "chat" },
    new Map([
      ["pc", pc],
      ["mac", mac],
    ]),
  );
const ids = (pc: JobThread[], mac?: JobThread[]) =>
  job(pc, mac).map((one) => `${one.computer}/${one.thread.id}`);
const stoppable = (pc: JobThread[], mac?: JobThread[]) =>
  job(pc, mac)
    .filter((one) => one.stoppable)
    .map((one) => one.thread.id);

describe("a chat's job", () => {
  it("has its helpers at every depth, parents first", () => {
    expect(ids([agent("b", "a"), thread("chat"), agent("a", "chat"), agent("c", "b")])).toEqual([
      "pc/a",
      "pc/b",
      "pc/c",
    ]);
  });

  it("follows a task delegated to a linked computer, and that task's own helpers", () => {
    const away = thread("away", { delegatedFrom: { threadId: "chat" } });
    expect(ids([thread("chat")], [away, agent("deeper", "away")])).toEqual([
      "mac/away",
      "mac/deeper",
    ]);
  });

  it("leaves out side chats, forks and their agents, and archived agents", () => {
    const side = thread("side", {
      lineage: {
        parentThreadId: "chat",
        relationshipToParent: "fork",
        rootThreadId: "chat",
        sideChat: true,
      },
    });
    const gone = agent("gone", "chat", { archivedAt: "2026-01-01T00:00:00Z" });
    expect(ids([thread("chat"), side, agent("of-side", "side"), gone])).toEqual([]);
  });

  it("keeps an agent whose parent is no longer listed", () => {
    expect(ids([thread("chat"), agent("left", "deleted")])).toEqual(["pc/left"]);
  });

  it("stops an agent only when its line leads to this chat", () => {
    const old = agent("old", "chat", { archivedAt: "2026-01-01T00:00:00Z" });
    expect(stoppable([thread("chat"), old, agent("under-old", "old")])).toEqual(["under-old"]);
    // An archived fork is not listed, so its helper only looks like this chat's.
    const away = thread("away", { delegatedFrom: { threadId: "fork-nested" } });
    const lost = [agent("fork-helper", "fork"), agent("fork-nested", "fork-helper")];
    expect(ids([thread("chat"), ...lost], [away])).toEqual([
      "pc/fork-helper",
      "pc/fork-nested",
      "mac/away",
    ]);
    expect(stoppable([thread("chat"), ...lost], [away])).toEqual([]);
    const own = agent("own", "chat", { creationSource: "provider" });
    expect(stoppable([thread("chat"), own, agent("a", "chat")])).toEqual(["a"]);
  });

  it("ends a provider's own agent with the running agent it works under", () => {
    const own = (id: string, parent: string) => agent(id, parent, { creationSource: "provider" });
    const agents = job([
      thread("chat"),
      agent("a", "chat"),
      own("under-a", "a"),
      own("deeper", "under-a"),
      own("direct", "chat"),
      own("under-direct", "direct"),
      agent("finished", "chat", { status: "completed" }),
      own("left", "finished"),
      agent("fork-helper", "fork"),
      own("under-fork", "fork-helper"),
    ]);
    const running = agents.filter((one) => isRunning(one.thread));
    expect(running.filter((one) => one.ends).map((one) => one.thread.id)).toEqual([
      "a",
      "under-a",
      "deeper",
    ]);
    expect(running.filter((one) => one.stoppable).map((one) => one.thread.id)).toEqual(["a"]);
  });

  it("ends where a loop closes", () => {
    const loop = [thread("chat"), agent("a", "chat"), agent("chat", "a")];
    expect(ids(loop)).toEqual(["pc/a"]);
  });

  it("counts an agent as running while it works or waits on its own background work", () => {
    const running = (more: Partial<JobThread>) => isRunning(thread("t", more));
    expect([
      running({}),
      running({ status: "waiting" }),
      running({ status: "completed" }),
      running({ status: "completed", activityRunStatus: "running" }),
      running({ latestRunId: null }),
      running({ latestRunId: null, activityRunStatus: "running" }),
      running({ pendingBackgroundTasks: [{ kind: "command" }] }),
      running({ status: "completed", pendingBackgroundTasks: [{ kind: "command" }] }),
      running({ status: "completed", pendingBackgroundTasks: [{ kind: "background_task" }] }),
      running({
        status: "completed",
        pendingBackgroundTasks: [{ kind: "command", awaited: true }],
      }),
      running({ status: "failed", pendingBackgroundTasks: [{ kind: "background_task" }] }),
    ]).toEqual([true, true, false, true, false, true, true, false, true, true, false]);
  });
});
