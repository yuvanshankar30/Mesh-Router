import { EnvironmentId, EventId, NodeId, RunId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
} from "@meshrouter/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { resolveJobAgentFacts } from "@meshrouter/client-runtime/state/job-tree";

import "~/index.css";

import { useRightPanelStore } from "~/rightPanelStore";
import {
  answerRpc,
  CODEX_PROVIDER,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  pushThreadEvent,
  pushThreadShell,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";

// The socket is the only fake layer, matching the other openApp browser tests.
// oxlint-disable-next-line meshrouter/no-mock-soup-in-tests -- swaps the WebSocket driver for fakeEnvironment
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

// Every agent row calls this as it renders, so its calls count row renders.
// oxlint-disable-next-line meshrouter/no-mock-soup-in-tests -- spies only, the real code runs
vi.mock(import("@meshrouter/client-runtime/state/job-tree"), { spy: true });

const START = DateTime.makeUnsafe("2026-03-17T19:00:00.000Z");
const END = DateTime.makeUnsafe("2026-03-17T19:05:00.000Z");
const CODEX = ProviderInstanceId.make("codex");
const leadId = ThreadId.make("job-lead");
const helperId = ThreadId.make("job-helper");
const nestedId = ThreadId.make("job-nested");

const runState = (working: boolean, tokens = 43_000): Partial<OrchestrationV2ThreadShell> =>
  working
    ? {
        status: "running",
        activityRunStatus: "running",
        activityRunStartedAt: START,
        activityTokensUsed: tokens,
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
    // Another job on the same computer, which no stop here may reach.
    {
      ...threadWithHistory(ThreadId.make("other-job"), 1),
      title: "Unrelated work",
      shell: runState(true),
    },
  ];
}

function fiftyHelperJob(bumpedIndex = -1, bumpedTokens = 88_000): ReadonlyArray<FakeThread> {
  const threads: FakeThread[] = [
    {
      ...threadWithHistory(leadId, 1),
      title: "Coordinate 50 helpers",
      shell: runState(true, 12_000),
    },
  ];
  for (let index = 0; index < 50; index += 1) {
    const id = ThreadId.make(`helper-${index}`);
    const parentId = index < 10 ? leadId : ThreadId.make(`helper-${index - 10}`);
    threads.push({
      ...threadWithHistory(id, 1),
      title: `Helper task ${index}`,
      shell: {
        ...under(parentId),
        ...runState(true, index === bumpedIndex ? bumpedTokens : 10_000 + index),
      },
    });
  }
  return threads;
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
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${nestedId}`);
  useRightPanelStore
    .getState()
    .open({ environmentId: ENVIRONMENT_ID, threadId: nestedId }, "subagents");

  const agents = app.getByRole("list", { name: "Agents in this job" }).getByRole("listitem");
  await expect.element(agents).toHaveLength(3);
  await expect
    .poll(() => agents.nth(0).element().textContent ?? "")
    .toMatch(/Ship the release.*Running.*43K tokens in context/);
  await expect
    .poll(() => agents.nth(1).element().textContent ?? "")
    .toMatch(/Check the parser.*Running.*Work account · GPT-5\.5 · 43K tokens in context/);
  await expect
    .poll(() => agents.nth(2).element().textContent ?? "")
    .toMatch(/Write parser tests.*Open now/);

  const stops = () => dispatchedCommands().filter(({ type }) => type === "thread.stop");
  // A row's actions show on hover or focus.
  await agents.nth(0).hover();
  await app.getByRole("button", { name: "Stop lead" }).click();
  await vi.waitFor(() => expect(stops()).toHaveLength(1));
  expect(stops()[0]).toMatchObject({ threadId: leadId, stopDelegatedTasks: false });
  expect(stops()[0]).not.toHaveProperty("wholeJob");
  await app.getByRole("button", { name: "Stop whole job" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  await vi.waitFor(() => {
    expect(stops()).toHaveLength(2);
  });
  expect(stops()[1]).toMatchObject({ threadId: leadId, wholeJob: true });
  expect(
    dispatchedCommands().filter(({ type }) => /stop|interrupt/.test(String(type))),
  ).toHaveLength(2);

  using _ended = installFakeEnvironment(nestedJob(false), options);
  // The lead's record of its task ends with it.
  const task = nestedJob(false)[0]!.subagents![0]!;
  pushThreadEvent({
    id: EventId.make("event-task-done"),
    type: "subagent.updated",
    threadId: leadId,
    occurredAt: END,
    payload: task,
  } as OrchestrationV2DomainEvent);
  await expect
    .poll(() => agents.nth(0).element().textContent ?? "")
    .toMatch(/Done.*5m.*51K tokens in context/);
  await expect.element(agents).toHaveLength(3);
  await expect
    .poll(() => agents.nth(2).element().textContent ?? "")
    .toMatch(/Done.*5m.*51K tokens in context/);
  await expect.element(app.getByRole("button", { name: "Stop whole job" })).not.toBeInTheDocument();
});

it("offers the agents panel when the only helper is a launched chat", async () => {
  using _job = installFakeEnvironment(
    [
      { ...threadWithHistory(leadId, 1), title: "Ship the release", shell: runState(false) },
      {
        ...threadWithHistory(helperId, 1),
        title: "Check the parser",
        shell: { launchedFrom: { threadId: leadId }, ...runState(false) },
      },
    ],
    options,
  );
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${leadId}`);

  await app.getByRole("button", { name: "Toggle right panel" }).click();
  await expect
    .element(app.getByRole("button", { name: /^Subagents/ }))
    .not.toHaveAttribute("aria-disabled");
});

it("says an older server may have left helpers running", async () => {
  using _job = installFakeEnvironment(nestedJob(true), {
    ...options,
    capabilities: { wholeJobStop: false },
  });
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${leadId}`);
  useRightPanelStore
    .getState()
    .open({ environmentId: ENVIRONMENT_ID, threadId: leadId }, "subagents");

  await app.getByRole("button", { name: "Stop whole job" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  await expect.element(app.getByText(/older version, so some helpers may still run/)).toBeVisible();
});

it("says an older server has no token budget instead of losing the number", async () => {
  using _job = installFakeEnvironment(nestedJob(true), {
    ...options,
    capabilities: { jobTokenBudget: false },
  });
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${leadId}`);
  useRightPanelStore
    .getState()
    .open({ environmentId: ENVIRONMENT_ID, threadId: leadId }, "subagents");

  await expect.element(app.getByText(/older version without token budgets/)).toBeVisible();
  await expect.element(app.getByRole("button", { name: /token budget/i })).not.toBeInTheDocument();
});

it("keeps Stop whole job while a helper waits at a limit, and drops it once stopped", async () => {
  const runId = RunId.make("run-at-limit");
  const resetAt = DateTime.formatIso(DateTime.add(DateTime.nowUnsafe(), { hours: 1 }));
  const atLimit: Partial<OrchestrationV2ThreadShell> = {
    ...runState(false),
    ...under(leadId),
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: resetAt,
    latestRunId: runId,
    limitRecovery: { runId, resetAt, autoResume: true },
  };
  const [lead, helper, nested] = nestedJob(false);
  using _job = installFakeEnvironment([lead!, { ...helper!, shell: atLimit }, nested!], options);
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${leadId}`);
  useRightPanelStore
    .getState()
    .open({ environmentId: ENVIRONMENT_ID, threadId: leadId }, "subagents");

  await expect.element(app.getByRole("button", { name: /token budget/i })).toBeVisible();
  const stop = app.getByRole("button", { name: "Stop whole job" });
  await stop.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter(({ type }) => type === "thread.stop")).toMatchObject([
      { threadId: leadId, wholeJob: true },
    ]),
  );
  pushThreadShell(helperId, {
    ...atLimit,
    latestRunStopRequested: true,
    limitRecovery: { runId, resetAt, autoResume: false },
  });
  await expect.element(stop).not.toBeInTheDocument();
});

it("shows the open helper's own helpers when the lead's computer is not connected", async () => {
  const [, helper, nested] = nestedJob(true);
  using _job = installFakeEnvironment(
    [
      {
        ...helper!,
        shell: {
          ...runState(true),
          delegatedFrom: {
            environmentId: EnvironmentId.make("far-computer"),
            threadId: leadId,
            title: "Ship the release",
          },
        },
      },
      nested!,
    ],
    options,
  );
  await page.viewport(1400, 900);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${helperId}`);
  useRightPanelStore
    .getState()
    .open({ environmentId: ENVIRONMENT_ID, threadId: helperId }, "subagents");

  const agents = app.getByRole("list", { name: "Agents in this job" }).getByRole("listitem");
  await expect.element(agents).toHaveLength(2);
  await expect.poll(() => agents.nth(1).element().textContent ?? "").toMatch(/Write parser tests/);
  await expect.element(app.getByText("The lead's computer is not connected.")).toBeVisible();
  await expect.element(app.getByRole("button", { name: "Stop whole job" })).not.toBeInTheDocument();
});

it("keeps 50 helpers fast on token ticks and readable at phone width in light and dark mode", async () => {
  using _job = installFakeEnvironment(fiftyHelperJob(), options);

  // The token budget button above the list takes a row; the list itself keeps its height.
  await page.viewport(390, 890);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${leadId}`);
  useRightPanelStore
    .getState()
    .open({ environmentId: ENVIRONMENT_ID, threadId: leadId }, "subagents");

  const panel = app.getByTestId("thread-subagents-panel");
  const list = app.getByRole("list", { name: "Agents in this job" });
  await expect
    .poll(() => list.getByRole("listitem").nth(0).element().textContent ?? "")
    .toMatch(/Coordinate 50 helpers/);

  // Only the row whose token count changed should mutate in the DOM.
  const listEl = list.element();
  // The virtual list mounts rows over several frames; let it finish first.
  await expect
    .poll(() => listEl.querySelector('[data-subagent-panel-row="helper-45"]')?.textContent)
    .toMatch(/Helper task 45/);
  const mutatedRows = new Set<string>();
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      // Running rows rewrite their elapsed time each second, which is no token tick.
      const textOf = (nodes: NodeList) => [...nodes].map((node) => node.textContent).join("");
      if (record.type === "childList" && textOf(record.addedNodes) === textOf(record.removedNodes))
        continue;
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      const row = target?.closest("[data-subagent-panel-row]");
      const id = row?.getAttribute("data-subagent-panel-row");
      if (id) mutatedRows.add(id);
    }
  });
  observer.observe(listEl, { subtree: true, characterData: true, childList: true });
  expect(resolveJobAgentFacts).toHaveBeenCalled();
  vi.mocked(resolveJobAgentFacts).mockClear();
  try {
    pushThreadShell(ThreadId.make("helper-0"), { ...runState(true, 88_000), ...under(leadId) });
    await expect
      .poll(
        () =>
          listEl.querySelector<HTMLElement>('[data-subagent-panel-row="helper-0"]')?.textContent ??
          "",
      )
      .toMatch(/88K tokens in context/);
  } finally {
    observer.disconnect();
  }
  expect([...mutatedRows]).toEqual(["helper-0"]);
  // A tick may redraw the row it belongs to, never the other 50.
  expect(vi.mocked(resolveJobAgentFacts).mock.calls.length).toBeLessThanOrEqual(2);

  const panelEl = panel.element();
  expect(panelEl.scrollWidth).toBeLessThanOrEqual(panelEl.clientWidth + 1);
  await expect.element(app.getByRole("button", { name: "Stop whole job" })).toBeVisible();

  // Compare actual rendered row text to the panel's background using WCAG contrast.
  const luminance = (color: string) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const rgb = context
      .getImageData(0, 0, 1, 1)
      .data.slice(0, 3)
      .map((c) => {
        const value = c / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
    return rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722;
  };
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle("dark", dark);
    const row = listEl.querySelector<HTMLElement>('[data-subagent-panel-row="helper-0"]')!;
    const facts = [...row.querySelectorAll<HTMLElement>("span")].find(
      (element) => element.childElementCount === 0 && element.textContent?.includes("88K tokens"),
    )!;
    const foreground = luminance(getComputedStyle(facts).color);
    const background = luminance(getComputedStyle(document.body).backgroundColor);
    const ratio =
      (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(facts.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(
      panelEl.getBoundingClientRect().right + 1,
    );
  }
});
