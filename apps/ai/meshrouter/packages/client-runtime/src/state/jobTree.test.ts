import { NodeId, ProviderThreadId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveJobTree,
  jobAgentTokenSource,
  lastReportedContextTokens,
  resolveJobAgentFacts,
  resolveJobLeadThreadId,
} from "./jobTree.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const START = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
const END = DateTime.makeUnsafe("2026-06-20T00:05:00.000Z");
const leadId = ThreadId.make("lead");
const helperId = ThreadId.make("helper");
const nestedId = ThreadId.make("nested");
const work = ProviderInstanceId.make("codex_work");

function shell(
  id: ThreadId,
  parentThreadId: ThreadId | null,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    ...v2ThreadShell,
    id,
    title: id,
    creationSource: parentThreadId === null ? "web" : "mcp",
    lineage: {
      rootThreadId: leadId,
      parentThreadId,
      relationshipToParent: parentThreadId === null ? null : "subagent",
    },
    ...overrides,
  };
}

const running = {
  status: "running",
  activityRunStatus: "running",
  activityRunStartedAt: START,
  latestRunStartedAt: START,
  activityTokensUsed: 43_000,
} satisfies Partial<OrchestrationV2ThreadShell>;
const ended = {
  status: "completed",
  activityRunStatus: null,
  latestRunStartedAt: START,
  latestRunCompletedAt: END,
  updatedAt: END,
} satisfies Partial<OrchestrationV2ThreadShell>;

const helperTask = (status: "running" | "completed"): OrchestrationV2Subagent => ({
  id: NodeId.make("task-helper"),
  threadId: leadId,
  runId: RunId.make("run-1"),
  parentNodeId: NodeId.make("node-1"),
  origin: "app_owned",
  createdBy: "agent",
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: work,
  providerThreadId: null,
  childThreadId: helperId,
  nativeTaskRef: null,
  prompt: "Check the parser",
  title: "Parser",
  model: "gpt-5.4",
  status,
  result: null,
  startedAt: START,
  completedAt: status === "completed" ? END : null,
  updatedAt: status === "completed" ? END : START,
});

const deriveNestedJob = (
  lead: Partial<OrchestrationV2ThreadShell>,
  helper: "running" | "completed",
  nested: Partial<OrchestrationV2ThreadShell>,
) =>
  deriveJobTree({
    leadThreadId: leadId,
    leadShell: shell(leadId, null, lead),
    projection: {
      runs: [{ id: RunId.make("run-1"), status: "completed", ordinal: 1, startedAt: START }],
      subagents: [helperTask(helper)],
    } as unknown as Pick<OrchestrationV2ThreadProjection, "runs" | "subagents">,
    shells: [
      shell(helperId, leadId, helper === "running" ? running : ended),
      shell(nestedId, helperId, nested),
    ],
  });

const summary = (tree: ReturnType<typeof deriveJobTree>) =>
  tree.rows.map((row) => {
    const agent = row.kind === "lead" ? row : row.agent;
    return [
      row.kind === "lead" ? row.thread.id : row.agent.childThreadId,
      row.depth,
      agent.status,
      agent.completedAt === null ? null : DateTime.formatIso(agent.completedAt),
    ];
  });

describe("resolveJobLeadThreadId", () => {
  const shells = (...threads: ReadonlyArray<OrchestrationV2ThreadShell>) =>
    new Map(threads.map((thread) => [thread.id, thread]));

  it("finds the lead from any agent of the job", () => {
    const job = shells(shell(leadId, null), shell(helperId, leadId), shell(nestedId, helperId));
    for (const id of [leadId, helperId, nestedId]) {
      expect(resolveJobLeadThreadId(id, job)).toBe(leadId);
    }
  });

  it("stops at side chats, forks, and ancestors it does not have", () => {
    const sideChat = shell(helperId, leadId);
    const fork = shell(helperId, leadId);
    for (const parent of [
      { ...sideChat, lineage: { ...sideChat.lineage, sideChat: true } },
      { ...fork, lineage: { ...fork.lineage, relationshipToParent: "fork" as const } },
    ]) {
      expect(
        resolveJobLeadThreadId(
          nestedId,
          shells(shell(leadId, null), parent, shell(nestedId, helperId)),
        ),
      ).toBe(helperId);
    }
    expect(resolveJobLeadThreadId(nestedId, shells(shell(nestedId, helperId)))).toBe(nestedId);
  });
});

describe("deriveJobTree", () => {
  it("nests a running job and offers to stop it from the lead", () => {
    const tree = deriveNestedJob(running, "running", running);
    expect(summary(tree)).toEqual([
      [leadId, 0, "running", null],
      [helperId, 1, "running", null],
      [nestedId, 2, "running", null],
    ]);
    expect(tree.stopTarget).toEqual({ threadId: leadId });
  });

  it("still offers Stop while only a nested agent works", () => {
    expect(deriveNestedJob(ended, "completed", running).stopTarget).toEqual({ threadId: leadId });
  });

  it("keeps the same tree, with end times, once the job ended", () => {
    const end = DateTime.formatIso(END);
    const tree = deriveNestedJob(ended, "completed", ended);
    expect(summary(tree)).toEqual([
      [leadId, 0, "completed", end],
      [helperId, 1, "completed", end],
      [nestedId, 2, "completed", end],
    ]);
    expect(tree.stopTarget).toBeNull();
  });

  it("lists each of 50 agents once, under the agent that started it", () => {
    const shells = Array.from({ length: 50 }, (_, index) =>
      shell(
        ThreadId.make(`agent-${index}`),
        // Ten agents under the lead, each with a chain of four more.
        index < 10 ? leadId : ThreadId.make(`agent-${index - 10}`),
        running,
      ),
    );
    const { rows } = deriveJobTree({
      leadThreadId: leadId,
      leadShell: shell(leadId, null, running),
      projection: null,
      shells,
    });
    const ids = rows.slice(1).map((row) => (row.kind === "agent" ? row.agent.childThreadId : null));
    expect(new Set(ids).size).toBe(50);
    rows.forEach((row, index) => {
      if (row.kind !== "agent") return;
      const parent = rows.slice(0, index).findLast((other) => other.depth === row.depth - 1);
      const parentId =
        parent?.kind === "lead" ? parent.thread.id : (parent?.agent.childThreadId ?? null);
      expect(parentId).toBe(row.agent.childShell?.lineage.parentThreadId);
    });
  });
});

describe("resolveJobAgentFacts", () => {
  const providers = [
    {
      instanceId: work,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Work account",
      models: [],
    },
  ] as unknown as ReadonlyArray<ServerProvider>;
  const facts = (...input: Parameters<typeof resolveJobAgentFacts>) => {
    const { accountLabel, modelLabel } = resolveJobAgentFacts(...input);
    return { accountLabel, modelLabel };
  };

  it("names the account and the model that ran", () => {
    expect(facts({ subagent: helperTask("running"), thread: null }, providers)).toEqual({
      accountLabel: "Work account",
      modelLabel: "GPT-5.4",
    });
  });

  it("leaves an unknown account, and a model a provider's own agent did not report, unknown", () => {
    const native = shell(nestedId, helperId, { creationSource: "provider" });
    expect(facts({ subagent: null, thread: native }, providers)).toEqual({
      accountLabel: null,
      modelLabel: null,
    });
  });
});

describe("agent tokens", () => {
  it("reads an ended agent's last report and never treats a missing count as zero", () => {
    expect(jobAgentTokenSource(shell(helperId, leadId, running))).toEqual({
      kind: "known",
      tokens: 43_000,
    });
    expect(
      jobAgentTokenSource(shell(helperId, leadId, { ...running, activityTokensUsed: null })),
    ).toEqual({ kind: "known", tokens: null });
    expect(jobAgentTokenSource(shell(helperId, leadId, ended))).toEqual({
      kind: "read",
      input: { threadId: helperId, revision: DateTime.formatIso(END) },
    });

    const active = ProviderThreadId.make("provider-active");
    const turn = (providerThreadId: ProviderThreadId, usedTokens: number, updatedAt: string) =>
      ({ providerThreadId, tokenUsage: { usedTokens, updatedAt } }) as never;
    const turns = [
      turn(active, 10, "2026-06-20T00:00:00.000Z"),
      turn(active, 20, "2026-06-20T00:01:00.000Z"),
      turn(ProviderThreadId.make("provider-left"), 99, "2026-06-20T00:02:00.000Z"),
    ];
    const thread = { activeProviderThreadId: active };
    expect(lastReportedContextTokens({ thread, providerTurns: turns })).toBe(20);
    expect(lastReportedContextTokens({ thread, providerTurns: [] })).toBeNull();
  });
});
