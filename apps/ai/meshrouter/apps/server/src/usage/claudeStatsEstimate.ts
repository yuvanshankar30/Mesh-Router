import type { UsageRecord } from "@meshrouter/provider-core/server/usage";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const ModelTotals = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadInputTokens: Schema.Number,
  cacheCreationInputTokens: Schema.Number,
});

const decodeStats = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      modelUsage: Schema.Record(Schema.String, ModelTotals),
      dailyModelTokens: Schema.Array(
        Schema.Struct({
          date: Schema.String,
          tokensByModel: Schema.Record(Schema.String, Schema.Number),
        }),
      ),
    }),
  ),
);

/** Fewer shared days than this say too little about how much the stats overcount. */
const MIN_SHARED_DAYS = 7;

/**
 * Claude Code deletes old transcripts but keeps daily totals in `stats-cache.json`. Those totals
 * add a reply once for every line it was written on, so they are scaled by how they compare with
 * the transcripts on the days that have both. Returns usage for the days before the oldest record.
 */
export function estimateClaudeHistory(
  statsJson: string,
  countedByDay: ReadonlyMap<string, number>,
): UsageRecord[] {
  const stats = Option.getOrUndefined(decodeStats(statsJson));
  if (stats === undefined) return [];
  let counted = 0;
  let reported = 0;
  let shared = 0;
  for (const { date, tokensByModel } of stats.dailyModelTokens) {
    const tokens = countedByDay.get(date);
    if (tokens === undefined) continue;
    shared += 1;
    counted += tokens;
    for (const value of Object.values(tokensByModel)) reported += value;
  }
  if (shared < MIN_SHARED_DAYS || reported <= 0) return [];
  const scale = Math.min(1, counted / reported);
  const oldest = [...countedByDay.keys()].reduce((a, b) => (a < b ? a : b));

  const records: UsageRecord[] = [];
  for (const { date, tokensByModel } of stats.dailyModelTokens) {
    const timestampMs = Date.parse(`${date}T12:00:00Z`);
    if (date >= oldest || Number.isNaN(timestampMs)) continue;
    for (const [model, value] of Object.entries(tokensByModel)) {
      // The stats split a model's tokens by kind only over its whole history.
      const usage = stats.modelUsage[model];
      if (usage === undefined) continue;
      const all =
        usage.inputTokens +
        usage.outputTokens +
        usage.cacheReadInputTokens +
        usage.cacheCreationInputTokens;
      if (all <= 0) continue;
      const share = (part: number) => Math.round((value * scale * part) / all);
      records.push({
        provider: "claude",
        sessionId: "",
        timestampMs,
        model,
        totals: {
          uncachedInputTokens: share(usage.inputTokens),
          cachedInputTokens: share(usage.cacheReadInputTokens),
          cacheCreationTokens: share(usage.cacheCreationInputTokens),
          outputTokens: share(usage.outputTokens),
          reasoningTokens: 0,
        },
        reportedCostUsd: null,
        speed: "standard",
        dedupeKey: null,
      });
    }
  }
  return records;
}
