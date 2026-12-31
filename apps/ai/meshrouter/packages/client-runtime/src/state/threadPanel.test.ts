import {
  EnvironmentId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@meshrouter/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@meshrouter/contracts/orchestrationV2";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@meshrouter/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../environment/scoped.ts";
import { buildJobTree } from "./jobTree.ts";
import { presentThreadShell, type ThreadStructureTurnItem } from "./models.ts";
import { v2Now, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { presentPendingBackgroundWork } from "./threadExecution.ts";
import { threadBackgroundWork, threadConnectors, threadOutputs } from "./threadPanel.ts";

const environmentId = EnvironmentId.make("environment");
const root = { environmentId, threadId: ThreadId.make("chat") };

const item = (over: Record<string, unknown>) =>
  ({
    id: TurnItemId.make("item"),
    runId: null,
    status: "completed",
    nativeItemRef: null,
    startedAt: v2Now,
    ...over,
  }) as unknown as ThreadStructureTurnItem;

const change = (operation: string, path: string, over: Record<string, unknown> = {}) =>
  item({ type: "file_change", fileName: path, changes: [{ operation, path, ...over }] });

describe("thread outputs", () => {
  const names = (turnItems: ThreadStructureTurnItem[], runs: unknown[] = []) =>
    threadOutputs({ turnItems, runs: runs as never }).map((output) => output.name);

  it("lists created files and sent attachments, newest first and each once", () => {
    const image = {
      type: "image",
      id: "a1",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 1,
    };
    expect(
      names([
        change("create", "docs/plan.md"),
        item({ type: "assistant_message", attachments: [image, { ...image, type: "hologram" }] }),
        change("edit", "src/old.ts"),
        change("create", "docs/plan.md"),
      ]),
    ).toEqual(["plan.md", "shot.png"]);
  });

  it("follows a moved file and drops deleted and rolled back ones", () => {
    const runId = RunId.make("undone");
    expect(
      names(
        [
          change("create", "a.md"),
          change("create", "b.md"),
          change("move", "c.md", { oldPath: "a.md" }),
          change("delete", "b.md"),
          { ...change("create", "undone.md"), runId },
        ],
        [{ id: runId, status: "rolled_back" }],
      ),
    ).toEqual(["c.md"]);
  });
});

it("puts connectors that need a person first", () => {
  const instanceId = ProviderInstanceId.make("codex");
  const failure = { canDisable: true, definedBy: "settings", projectId: null } as const;
  const signIn = { threadId: root.threadId, providerThreadId: "provider-thread" } as never;
  const server = (name: string) =>
    ({ name, summary: "", definedBy: "settings", settingsEnabled: true, enabled: true }) as never;
  expect(
    threadConnectors({
      settings: DEFAULT_SERVER_SETTINGS,
      projectId: ProjectId.make("project"),
      providerInstanceId: instanceId,
      providers: [
        {
          instanceId,
          mcpStartupFailures: [
            { ...failure, name: "broken" },
            { ...failure, name: "agents-own", definedBy: "agent", signIn },
            { ...failure, name: "elsewhere", projectId: ProjectId.make("other") },
          ],
        },
      ],
      tools: { mcpServers: [server("alpha"), server("broken"), server("mail")] },
      gateways: [
        {
          projectId: undefined,
          value: {
            enabled: true,
            servers: [{ name: "mail" as never, summary: "", signIn: "signed-out" }],
          },
        },
      ],
    }).map((connector) => [connector.name, connector.state, connector.gateway !== null]),
  ).toEqual([
    ["agents-own", "sign-in", false],
    ["mail", "sign-in", true],
    ["broken", "failed", false],
    ["alpha", "ready", false],
  ]);
});

describe("background work", () => {
  const thread = (id: string, over: Partial<OrchestrationV2ThreadShell>) =>
    presentThreadShell(environmentId, { ...v2ThreadShell, id: ThreadId.make(id), ...over });
  const running = { status: "running", activityRunStatus: "running" } as const;
  const command = {
    kind: "command",
    taskId: NodeId.make("task"),
    description: "pnpm test",
  } as never;
  const work = (over: Partial<Parameters<typeof threadBackgroundWork>[0]>) =>
    threadBackgroundWork({
      job: buildJobTree(
        root,
        new Map([
          [
            scopedThreadKey(root),
            [
              thread("helper", { ...running, title: "Helper" }),
              thread("done", { status: "completed" }),
              thread("broken", { status: "failed" }),
            ],
          ],
        ]),
      ),
      rows: [],
      tasks: [],
      turnItems: [],
      replyRuns: false,
      ...over,
    });

  it("lists what runs and counts what ended", () => {
    const result = work({ tasks: [command] });
    expect(result.running.map((row) => [row.kind, row.title])).toEqual([
      ["agent", "Helper"],
      ["command", "pnpm test"],
    ]);
    expect([result.finished, result.failed]).toEqual([1, 1]);
  });

  it("lists a helper that ended once, though the chat still waits to read its report", () => {
    const ended = {
      kind: "background_task",
      taskId: "done",
      description: "Done",
      endedSubagent: true,
    } as never;
    expect(work({ tasks: [ended] }).running.map((row) => row.title)).toEqual(["Helper"]);
    const helper = { kind: "subagent", taskId: "helper", description: "Helper" } as never;
    const labels = (tasks: ReadonlyArray<never>) =>
      presentPendingBackgroundWork(tasks)?.items.map((item) => item.label);
    expect(labels([ended, helper])).toEqual(["Helper"]);
    // A dev server is no reason to wait, so the line names what is.
    expect(labels([ended, command])).toContain("Done");
    expect(labels([ended])).toEqual(["Done"]);
  });

  it("stops the chat's own commands only while no reply runs", () => {
    const ids = (result: ReturnType<typeof work>) =>
      result.stopAll.targets.map((target) => target.input.threadId);
    expect(ids(work({ tasks: [command] }))).toEqual(["helper", "chat"]);
    const busy = work({ tasks: [command], replyRuns: true });
    expect(ids(busy)).toEqual(["helper"]);
    expect(busy.stopAll.unstoppable).toBe(1);
    expect(busy.running.at(-1)?.stop).toBeNull();
  });

  it("offers one command its own stop only when nothing else would end with it", () => {
    const other = { ...(command as object), taskId: "other" } as never;
    const job = buildJobTree(root, new Map());
    const stop = (over: Parameters<typeof work>[0]) => work(over).running.at(-1)?.stop;
    expect(stop({ job, tasks: [command] })).not.toBeNull();
    expect(stop({ job, tasks: [command, other] })).toBeNull();
    // Stopping the chat ends its helpers too, and "Helper" still runs.
    expect(stop({ tasks: [command] })).toBeNull();
  });

  it("counts a cancelled or interrupted helper as stopped, not done", () => {
    const job = buildJobTree(
      root,
      new Map([
        [
          scopedThreadKey(root),
          [
            thread("cancelled", { status: "cancelled" }),
            thread("interrupted", { status: "interrupted" }),
            thread("done", { status: "completed" }),
          ],
        ],
      ]),
    );
    const result = work({ job });
    expect([result.finished, result.stopped, result.failed]).toEqual([1, 2, 0]);
    expect(result.running).toEqual([]);
  });

  it("puts a helper's helper one level deeper than the chat's own helper", () => {
    const helperKey = scopedThreadKey({
      environmentId,
      threadId: ThreadId.make("helper"),
    });
    const job = buildJobTree(
      root,
      new Map([
        [scopedThreadKey(root), [thread("helper", { ...running, title: "Helper" })]],
        [helperKey, [thread("nested", { ...running, title: "Nested" })]],
      ]),
    );
    expect(work({ job }).running.map((row) => [row.title, row.depth])).toEqual([
      ["Helper", 0],
      ["Nested", 1],
    ]);
  });
});
