import { assert, describe, it } from "@effect/vitest";

import { estimateClaudeHistory } from "./claudeStatsEstimate.ts";

const day = (n: number) => `2026-08-${String(n).padStart(2, "0")}`;

// Two days before the oldest record, then seven days that both have.
const stats = JSON.stringify({
  modelUsage: {
    "claude-opus-5": {
      inputTokens: 100,
      outputTokens: 100,
      cacheReadInputTokens: 700,
      cacheCreationInputTokens: 100,
    },
  },
  dailyModelTokens: Array.from({ length: 9 }, (_, i) => ({
    date: day(i + 1),
    tokensByModel: { "claude-opus-5": 1000 },
  })),
});
const counted = new Map(Array.from({ length: 7 }, (_, i) => [day(i + 3), 400]));

describe("estimateClaudeHistory", () => {
  it("scales the days before the oldest record by what the shared days really used", () => {
    const records = estimateClaudeHistory(stats, counted);
    assert.deepStrictEqual(
      records.map((record) => record.timestampMs),
      [day(1), day(2)].map((date) => Date.parse(`${date}T12:00:00Z`)),
    );
    assert.deepStrictEqual(records[0]?.totals, {
      uncachedInputTokens: 40,
      cachedInputTokens: 280,
      cacheCreationTokens: 40,
      outputTokens: 40,
      reasoningTokens: 0,
    });
  });

  it("estimates nothing without enough shared days to scale by", () => {
    assert.deepStrictEqual(estimateClaudeHistory(stats, new Map([[day(3), 400]])), []);
    assert.deepStrictEqual(estimateClaudeHistory("not json", counted), []);
  });
});
