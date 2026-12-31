import { describe, expect, it } from "vite-plus/test";
import {
  deriveWorkflowGroups,
  projectedSubagentsToRuntime,
} from "@meshrouter/client-runtime/state/subagentRuntime";
import { ThreadId } from "@meshrouter/contracts/baseSchemas";
import type {
  OrchestrationV2SubagentWorkflow,
  OrchestrationV2ThreadShell,
} from "@meshrouter/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { mSource } from "gt-react-native";

import {
  agentRowDisplaySubagent,
  resolveSubagentRowPresentation,
  workflowRail,
} from "./threadAgentsPresentation";

const base = {
  title: null,
  prompt: "Audit the timestamps",
  status: "running" as const,
  result: null,
  childThreadId: "thread-child" as never,
};

describe("resolveSubagentRowPresentation", () => {
  it("leads with the result once the agent has settled", () => {
    const row = resolveSubagentRowPresentation({
      ...base,
      status: "completed",
      progress: "Reading files",
      result: "Found two\n  problems",
    });

    expect(row.detail).toBe("Found two problems");
    expect(row.tone).toBe("completed");
    expect(row.statusLabel).toBe("Completed");
  });
});

type WorkflowAgent = OrchestrationV2SubagentWorkflow["agents"][number];

const workflowRailOf = (
  agents: ReadonlyArray<WorkflowAgent>,
  status: "running" | "completed" = "running",
) =>
  workflowRail(
    deriveWorkflowGroups(
      projectedSubagentsToRuntime([
        {
          id: "workflow",
          title: "Mobile Stop review",
          prompt: "",
          model: null,
          status,
          result: null,
          startedAt: DateTime.makeUnsafe("2026-08-01T10:00:00.000Z"),
          completedAt: null,
          updatedAt: DateTime.makeUnsafe("2026-08-01T10:00:05.000Z"),
          workflow: {
            phases: [
              { index: 0, title: "Inspect" },
              { index: 1, title: "Verify" },
              { index: 2, title: "Report" },
            ],
            agents,
          },
        },
      ]),
    )[0]!,
  );

const agent = (
  index: number,
  phaseIndex: number | undefined,
  state: WorkflowAgent["state"],
  overrides: Partial<WorkflowAgent> = {},
): WorkflowAgent => ({
  index,
  label: `agent ${index}`,
  state,
  ...(phaseIndex === undefined ? {} : { phaseIndex }),
  ...overrides,
});

describe("workflowRail", () => {
  it("keeps declared phases without agents and gives unphased agents a stop", () => {
    const rail = workflowRailOf([
      agent(1, 0, "completed"),
      agent(2, 1, "running"),
      agent(3, undefined, "queued"),
    ]);

    expect(rail.map((item) => [item.title, item.tone, item.members.length])).toEqual([
      ["Inspect", "completed", 1],
      ["Verify", "working", 1],
      ["Report", "queued", 0],
      ["Other", "queued", 1],
    ]);
  });
});

describe("agentRowDisplaySubagent", () => {
  const parentThreadId = ThreadId.make("lead");
  const childThreadId = ThreadId.make("helper");
  const shellBase = {
    id: childThreadId,
    title: "Helper task",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: {
      driver: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    },
  } as unknown as OrchestrationV2ThreadShell;

  it("omits unverified copied model for provider-created helper threads", () => {
    const providerRow = agentRowDisplaySubagent(
      {
        subagent: null,
        parentThreadId,
        childThreadId,
        status: "running",
        childShell: { ...shellBase, creationSource: "provider" },
      },
      mSource,
    );
    expect(providerRow?.model).toBeNull();
    expect(providerRow?.modelSelection).toBeUndefined();
    expect(providerRow?.title).toBe("Helper task");

    const appRow = agentRowDisplaySubagent(
      {
        subagent: null,
        parentThreadId,
        childThreadId,
        status: "running",
        childShell: { ...shellBase, title: "New thread", creationSource: "mobile" },
      },
      mSource,
    );
    // The stored title of a chat without one.
    expect(appRow?.title).toBe("New chat");
    expect(appRow?.model).toBe("gpt-5.4");
    expect(appRow?.modelSelection).toEqual(shellBase.modelSelection);
  });
});
