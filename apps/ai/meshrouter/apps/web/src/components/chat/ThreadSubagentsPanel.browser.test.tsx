import { NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import * as primaryAuth from "~/environments/primary/auth";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  answerRpc,
  CODEX_PROVIDER,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

vi.mock("~/environments/primary/auth", { spy: true });

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const START = DateTime.makeUnsafe("2026-03-17T19:00:00.000Z");
const END = DateTime.makeUnsafe("2026-03-17T19:05:00.000Z");
const CODEX = ProviderInstanceId.make("codex");
const leadId = ThreadId.make("job-lead");
const helperId = ThreadId.make("job-helper");
const nestedId = ThreadId.make("job-nested");

const runState = (working: boolean): Partial<OrchestrationV2ThreadShell> =>
  working
    ? {
        status: "running",
        activityRunStatus: "running",
        activityRunStartedAt: START,
        activityTokensUsed: 43_000,
      }
    : {
        status: "completed",
        activityRunStatus: null,
        latestRunStartedAt: START,
        latestRunCompletedAt: END,
        updatedAt: END,
      };

const under = (parentThreadId: ThreadId): Partial<OrchestrationV2ThreadShell> => ({
  createdBy: "agent",
  creationSource: "mcp",
  lineage: { rootThreadId: leadId, parentThreadId, relationshipToParent: "subagent" },
});

function nestedJob(working: boolean): ReadonlyArray<FakeThread> {
  const task: OrchestrationV2Subagent = {
    id: NodeId.make("task-helper"),
    threadId: leadId,
    runId: null,
    parentNodeId: NodeId.make("node-lead"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: CODEX,
    providerThreadId: null,
    childThreadId: helperId,
    nativeTaskRef: null,
    prompt: "Check the parser",
    title: "Check the parser",
    model: "gpt-5.5",
    status: working ? "running" : "completed",
    result: null,
    startedAt: START,
    completedAt: working ? null : END,
    updatedAt: working ? START : END,
  };
  return [
    {
      ...threadWithHistory(leadId, 1),
      title: "Ship the release",
      subagents: [task],
      shell: runState(working),
    },
    {
      ...threadWithHistory(helperId, 1),
      title: "Check the parser",
      shell: { ...under(leadId), ...runState(working) },
    },
    {
      ...threadWithHistory(nestedId, 1),
      title: "Write parser tests",
      shell: { ...under(helperId), ...runState(working) },
    },
  ];
}

const options = {
  acceptCommands: true,
  providers: [{ ...CODEX_PROVIDER, displayName: "Work account" }],
};

it("shows the whole job from a nested agent, stops it from the lead, and keeps it once it ends", async () => {
  using _running = installFakeEnvironment(nestedJob(true), options);
  using _tokens = answerRpc(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, () =>
    Effect.succeed({
      thread: { activeProviderThreadId: null },
      providerTurns: [
        { providerThreadId: null, tokenUsage: { usedTokens: 51_000, updatedAt: "2026-03-17" } },
      ],
    }),
  );
  using _auth = vi
    .spyOn(primaryAuth, "resolveInitialServerAuthGateState")
    .mockResolvedValue({ status: "authenticated" });
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${nestedId}`);
  useRightPanelStore
    .getState()
    .open({ environmentId: ENVIRONMENT_ID, threadId: nestedId }, "subagents");

  const agents = app.getByRole("list", { name: "Agents in this job" }).getByRole("listitem");
  await expect.element(agents).toHaveLength(3);
  await expect.element(agents.nth(0)).toHaveTextContent(/Ship the release.*Running.*43K tokens in context/);
  await expect
    .element(agents.nth(1))
    .toHaveTextContent(/Check the parser.*Running.*Work account · GPT-5.5 · 43K tokens in context/);
  await expect.element(agents.nth(2)).toHaveTextContent(/Write parser tests.*Open now/);

  await app.getByRole("button", { name: "Stop whole job" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  await vi.waitFor(() => {
    expect(dispatchedCommands().filter(({ type }) => type === "thread.stop")).toMatchObject([
      { threadId: leadId },
    ]);
  });

  using _ended = installFakeEnvironment(nestedJob(false), options);
  await expect.element(agents.nth(0)).toHaveTextContent(/Done.*5m.*51K tokens in context/);
  await expect.element(agents).toHaveLength(3);
  await expect.element(agents.nth(2)).toHaveTextContent(/Done.*5m.*51K tokens in context/);
  await expect
    .element(app.getByRole("button", { name: "Stop whole job" }))
    .not.toBeInTheDocument();
});
