import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as ServerSettings from "../serverSettings.ts";
import { makeHelperPlaces } from "./HelperPlaces.ts";
import { jobBudgetWarningReached, summarizeJobUsage, type JobUsageTurn } from "./JobTokenUsage.ts";

const turn = (id: string, overrides: Partial<JobUsageTurn> = {}): JobUsageTurn => ({
  id,
  nativeParentTurnId: null,
  usageStatus: "complete",
  localCommand: null,
  hasSubagents: null,
  inputTokens: 10,
  outputTokens: 5,
  otherInputTokens: null,
  otherOutputTokens: null,
  remoteTask: 0,
  ...overrides,
});

it("uses a native ledger once, or falls back to separately reported native turns", () => {
  const native = turn("native", { nativeParentTurnId: "lead" });
  const nested = turn("nested", { nativeParentTurnId: "native" });
  const lead = turn("lead", { hasSubagents: 1 });
  assert.deepEqual(summarizeJobUsage([lead, native, nested], false), {
    usedTokens: 45,
    lowerBound: false,
  });
  assert.deepEqual(
    summarizeJobUsage(
      [{ ...lead, otherInputTokens: 0, otherOutputTokens: 0 }, native, nested],
      false,
    ),
    { usedTokens: 45, lowerBound: false },
  );
  assert.deepEqual(
    summarizeJobUsage(
      [{ ...lead, otherInputTokens: 20, otherOutputTokens: 10 }, native, nested, native],
      false,
    ),
    { usedTokens: 45, lowerBound: false },
  );
});

it("excludes commands and describes missing provider or peer usage as a lower bound", () => {
  const report = summarizeJobUsage(
    [
      turn("local-command", { localCommand: 1 }),
      turn("partial", { usageStatus: "partial", outputTokens: null }),
      turn("remote", { remoteTask: 1 }),
    ],
    false,
  );
  assert.equal(report.usedTokens, 10);
  assert.equal(report.lowerBound, true);
  assert.match(report.message ?? "", /lower bound/);
});

it("warns before reaching small budgets and at exactly 80% for 100 tokens", () => {
  for (const budget of [1, 2, 3, 4]) {
    assert.isTrue(jobBudgetWarningReached(budget - 1, budget));
  }
  assert.isFalse(jobBudgetWarningReached(4, 6));
  assert.isTrue(jobBudgetWarningReached(5, 6));
  assert.isFalse(jobBudgetWarningReached(79, 100));
  assert.isTrue(jobBudgetWarningReached(80, 100));
});

it("uses the native task's parent turn when the provider's fork link is missing", () => {
  const lead = turn("lead", { hasSubagents: 1, otherInputTokens: 7, otherOutputTokens: 3 });
  const child = turn("child", {
    nativeTaskParentTurnId: "lead",
    inputTokens: 7,
    outputTokens: 3,
  });
  assert.deepEqual(summarizeJobUsage([lead, child], false), {
    usedTokens: 25,
    lowerBound: false,
  });
  assert.equal(
    summarizeJobUsage([{ ...lead, otherInputTokens: null, otherOutputTokens: null }, child], false)
      .usedTokens,
    25,
  );
});

it.effect("skips unlimited jobs and reuses budgeted counts until the next usage revision", () =>
  Effect.gen(function* () {
    const id = ThreadId.make("thread:budget");
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    let lookups = 0;
    let scans = 0;
    let hasBudgets = false;
    let revision = 0;
    const places = yield* makeHelperPlaces({
      serverSettings,
      projectionStore: {
        getHelperLinks: () =>
          Effect.sync(() => {
            lookups += 1;
            return new Map();
          }),
        listHelperHolders: () => Effect.succeed([]),
        listBackgroundWorkThreads: () => Effect.succeed([]),
        getLimitRecoveryCandidates: () => Effect.succeed([]),
        getJobTokenBudget: () => Effect.succeed(100),
        getJobTokenUsage: () =>
          Effect.sync(() => ({
            usedTokens: ++scans,
            lowerBound: false,
          })),
      },
      jobUsageState: () => ({ hasBudgets, revision }),
      sentJobsFile: { load: Effect.succeed([]), save: () => Effect.void },
    });
    assert.isUndefined(yield* places.usage(id));
    assert.equal(lookups, 0);
    assert.equal(scans, 0);
    hasBudgets = true;
    assert.equal((yield* places.usage(id))?.usedTokens, 1);
    assert.equal((yield* places.usage(id))?.usedTokens, 1);
    revision += 1;
    assert.equal((yield* places.usage(id))?.usedTokens, 2);
  }).pipe(Effect.provide(ServerSettings.layerTest())),
);
