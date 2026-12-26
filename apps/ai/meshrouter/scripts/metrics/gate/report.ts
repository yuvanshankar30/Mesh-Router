// The numbers gate-metrics.ts writes, and the limit for each.
export interface Result {
  readonly size: Readonly<Record<string, number>>;
  readonly machine: string;
  readonly readings: ReadonlyArray<Readonly<Record<string, number>>>;
}

interface Limit {
  readonly label: string;
  readonly limit: number;
}

export const LIMITS: Readonly<Record<string, Limit>> = {
  firstLoadMs: { label: "First load until the chats show (ms)", limit: 5_000 },
  firstLoadRequests: { label: "First load: requests", limit: 200 },
  firstLoadBrowserKB: { label: "First load: gate to browser (KB)", limit: 6_000 },
  firstLoadComputerHttpKB: { label: "First load: computer to gate, requests (KB)", limit: 200 },
  firstLoadComputerSocketKB: { label: "First load: computer to gate, socket (KB)", limit: 200 },
  openLongMs: { label: "Open the very long chat (ms)", limit: 1_000 },
  openLongHttpKB: { label: "Open it: computer to gate, requests (KB)", limit: 100 },
  openLongSocketKB: { label: "Open it: computer to gate, socket (KB)", limit: 100 },
  typingMedianMs: { label: "Typing: key to screen, median (ms)", limit: 50 },
  typingWorstMs: { label: "Typing: key to screen, worst (ms)", limit: 200 },
  pageHeapMB: { label: "Page memory (MB)", limit: 200 },
  pageDomNodes: { label: "Page elements", limit: 10_000 },
  homeKBPerMinute: { label: "Watching the list, agents at work (KB a minute)", limit: 500 },
  watchKBPerMinute: { label: "Watching one working chat (KB a minute)", limit: 500 },
  serverMB: { label: "Server memory (MB)", limit: 1_000 },
};

export const median = (values: ReadonlyArray<number>) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

const valuesOf = (result: Result, name: string) =>
  result.readings.map((reading) => reading[name] ?? Number.NaN);

export const overLimit = (result: Result) =>
  Object.keys(LIMITS).filter((name) => !(median(valuesOf(result, name)) <= LIMITS[name]!.limit));

export const table = (result: Result) =>
  [
    `${Object.entries(result.size)
      .map(([name, value]) => `${name} ${value}`)
      .join(", ")}`,
    result.machine,
    "",
    "| What | Median | Lowest to highest | Limit |",
    "| :-- | --: | --: | --: |",
    ...Object.entries(LIMITS).map(([name, { label, limit }]) => {
      const values = valuesOf(result, name);
      return `| ${label} | ${median(values)} | ${Math.min(...values)} to ${Math.max(...values)} | ${limit} |`;
    }),
  ].join("\n");
