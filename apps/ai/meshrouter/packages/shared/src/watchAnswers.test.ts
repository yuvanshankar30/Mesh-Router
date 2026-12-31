import { describe, expect, it } from "vite-plus/test";

import {
  watchAccounts,
  watchChat,
  watchLists,
  watchMessage,
  WatchRefusal,
  watchRuntimeMode,
  watchStop,
  type WatchThread,
} from "./watchAnswers.ts";

const selection = { instanceId: "claude", model: "opus" };
const thread = (id: string, more: Partial<WatchThread> = {}): WatchThread => ({
  id,
  projectId: "p1",
  title: id,
  updatedAt: "2026-01-01T00:00:00.000Z",
  modelSelection: selection,
  ...more,
});
const messageId = "0f8fad5b-d9cb-469f-a165-70867728950e";
const code = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof WatchRefusal ? `${error.status} ${error.code}` : error;
  }
  return "answered";
};

describe("watch lists", () => {
  it("shows the 25 newest chats of the person, newest first", () => {
    const many = Array.from({ length: 30 }, (_, at) =>
      thread(`t${at}`, { updatedAt: `2026-01-01T00:00:${String(at).padStart(2, "0")}.000Z` }),
    );
    const { threads, projects } = watchLists({
      threads: [
        ...many,
        thread("fork", { lineage: { parentThreadId: "t1" }, updatedAt: "2027" }),
        thread("archived", { archivedAt: "2026", updatedAt: "2027" }),
        thread("deleted", { deletedAt: "2026", updatedAt: "2027" }),
      ],
      projects: [
        { id: "p1", title: "Site" },
        { id: "p2", title: "Old", archivedAt: "2026" },
      ],
    });
    expect(threads).toHaveLength(25);
    expect(threads[0]).toEqual({
      id: "t29",
      project: "p1",
      title: "t29",
      updatedAt: "2026-01-01T00:00:29.000Z",
      state: "done",
      account: "claude",
      model: "opus",
    });
    expect(projects).toEqual([{ id: "p1", title: "Site" }]);
  });

  it.each([
    ["waiting", { pendingRuntimeRequest: {}, activeRunId: "r1" }],
    ["waiting", { hasActionableProposedPlan: true }],
    ["working", { activeRunId: "r1", lastError: "old" }],
    ["failed", { status: "failed" }],
    ["failed", { lastError: "No credit" }],
    ["done", { status: "completed" }],
  ] as const)("says %s for %j", (state, more) => {
    const shell = { threads: [thread("t1", more)], projects: [] };
    expect(watchLists(shell).threads[0]?.state).toBe(state);
  });
});

describe("a chat", () => {
  const message = (id: string, more: object = {}) => ({
    id,
    role: "user",
    text: id,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...more,
  });
  const projection = {
    thread: { title: "Fix it", modelSelection: selection },
    runs: [{ id: "r1", status: "failed" }],
    runtimeRequests: [],
    messages: [message("m1")],
    turnItems: [{ type: "error", runId: "r1", failure: { message: "x".repeat(400) } }],
  };

  it("keeps the last 30 messages, 4000 characters each and 300 of a failure", () => {
    const chat = watchChat("t1", {
      ...projection,
      messages: [
        ...Array.from({ length: 31 }, (_, at) => message(`m${at}`)),
        message("system", { role: "system" }),
        message("blank", { text: " " }),
        message("long", { role: "assistant", text: "y".repeat(4001) }),
      ],
    });
    expect(chat.messages).toHaveLength(30);
    expect(chat.messages.at(-1)).toMatchObject({ id: "long", mine: false, cut: true });
    expect(chat.messages.at(-1)?.text).toHaveLength(4000);
    expect(chat.problem).toHaveLength(300);
    expect(chat).toMatchObject({ state: "failed", run: null, options: [] });
    expect(chat).not.toHaveProperty("agents");
  });

  it("names the sender of a message that is not the person's", () => {
    const { messages } = watchChat("t1", {
      ...projection,
      messages: [
        message("mine"),
        message("agent", { createdBy: "agent", creationSource: "mcp" }),
        message("server", {
          createdBy: "agent",
          creationSource: "server",
          text: 'Delegated task "Tests" [completed] (…a1b2)\nmore',
        }),
      ],
    });
    expect(messages).toMatchObject([
      { mine: true, cut: false },
      { mine: false, from: "agent" },
      { mine: false, from: "server", text: 'Agent "Tests" completed.', cut: true },
    ]);
  });

  it("gives the run Stop can stop, and the agents it was told of", () => {
    const agents = { running: 2, stoppable: 1, unreached: 0 };
    const runs = [
      { id: "r1", status: "running" },
      { id: "r2", status: "queued" },
    ];
    expect(watchChat("t1", { ...projection, runs }, agents)).toMatchObject({
      state: "working",
      run: "r1",
      agents,
    });
  });
});

describe("accounts", () => {
  it("lists only those that can answer, with switches and lists", () => {
    const provider = {
      instanceId: "codex",
      driver: "codex",
      enabled: true,
      status: "ready",
      models: [
        {
          slug: "gpt",
          capabilities: {
            optionDescriptors: [
              {
                id: "serviceTier",
                label: "Tier",
                type: "select" as const,
                currentValue: "default",
                options: [
                  { id: "default", label: "Default" },
                  { id: "priority", label: "Priority" },
                ],
              },
              {
                id: "effort",
                label: "Effort",
                type: "select" as const,
                promptInjectedValues: ["ultra"],
                options: [
                  { id: "low", label: "Low", isDefault: true },
                  { id: "high", label: "High" },
                  { id: "ultra", label: "Ultra" },
                ],
              },
            ],
          },
        },
      ],
    };
    const { accounts } = watchAccounts([
      provider,
      { ...provider, enabled: false },
      { ...provider, status: "error" },
      { ...provider, models: [] },
    ]);
    expect(accounts).toEqual([
      {
        id: "codex",
        kind: "codex",
        name: "codex",
        model: "gpt",
        models: [
          {
            id: "gpt",
            name: "gpt",
            options: [
              {
                id: "serviceTier",
                label: "Fast Mode",
                on: "priority",
                off: "default",
                value: "default",
              },
              {
                id: "effort",
                label: "Effort",
                choices: [
                  { id: "low", label: "Low" },
                  { id: "high", label: "High" },
                ],
                value: "low",
              },
            ],
          },
        ],
      },
    ]);
  });
});

describe("what a new chat may do", () => {
  it.each([
    [undefined, undefined, undefined, "approval-required"],
    ["full-access", undefined, undefined, "full-access"],
    ["full-access", "auto", undefined, "auto"],
    ["full-access", undefined, "auto-accept-edits", "auto-accept-edits"],
    ["approval-required", undefined, "full-access", "approval-required"],
    ["full-access", undefined, "something-new", "approval-required"],
  ])("setting %s, project %s, limit %s: %s", (own, project, limit, mode) => {
    const settings = {
      defaultRuntimeMode: own,
      projectSettingsOverrides: { p1: { defaultRuntimeMode: project } },
    };
    const managedPolicy = limit === undefined ? undefined : { limits: { maxRuntimeMode: limit } };
    expect(watchRuntimeMode({ settings, managedPolicy }, "p1")).toBe(mode);
  });
});

describe("a message", () => {
  const input = { id: messageId, text: " Fix\n it ", thread: "t1" };

  it("replies in a chat under one id, with the chat's own model unless one is named", () => {
    const reply = watchMessage(input);
    expect(reply).toMatchObject({
      kind: "reply",
      thread: "t1",
      command: { commandId: `watch:${messageId}`, messageId, text: " Fix\n it ", threadId: "t1" },
    });
    expect(reply.kind === "reply" && "modelSelection" in reply.command).toBe(false);
  });

  it("starts a chat named by its message", () => {
    const start = watchMessage({
      ...input,
      thread: "",
      project: "p1",
      account: "claude",
      model: "opus",
    });
    expect(start.kind === "new" && start.launch("auto")).toMatchObject({
      threadId: messageId,
      projectId: "p1",
      title: "Fix it",
      runtimeMode: "auto",
      modelSelection: { instanceId: "claude", model: "opus", options: [] },
      initialMessage: { messageId: `${messageId}:1` },
    });
  });

  it.each([
    [{ id: "x" }],
    [{ text: " " }],
    [{ text: 1 }],
    [{ thread: "a/b" }],
    [{ thread: undefined }],
    [{ thread: undefined, account: "claude", model: "opus" }],
    [
      {
        account: "claude",
        model: "opus",
        options: Array.from({ length: 13 }, () => ({ id: "a", value: true })),
      },
    ],
    [{ account: "claude", model: "opus", options: [null] }],
  ])("refuses %j", (more) => {
    expect(code(() => watchMessage({ ...input, ...more }))).toBe("400 bad_request");
  });

  it("stops only a named run", () => {
    expect(watchStop({ thread: "t1", run: "r1" }, "c1")).toEqual({
      type: "run.interrupt",
      commandId: "c1",
      threadId: "t1",
      runId: "r1",
    });
    expect(code(() => watchStop({ thread: "t1" }, "c1"))).toBe("400 bad_request");
  });
});

it("imports nothing, so the gate can bundle it by its path", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const file of ["watchAnswers.ts", "jobAgents.ts"]) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*(?:import|export)\b.*\bfrom\b/m);
  }
});
