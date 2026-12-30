// The numbers gate-metrics.ts and connect-metrics.ts write, and the limit for each.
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

/**
 * For connect-metrics.ts, December 30, 2026. A calm trip to the computer is about 160 ms with its
 * delays, so each calm limit is crossed by one or two more waits one after another. A busy computer
 * answers in steps of about 1.7 s, and its medians move by some hundreds of ms from run to run, so
 * those limits only catch about one more step.
 */
export const CONNECT_LIMITS: Readonly<Record<string, Limit>> = {
  "calm.first.list": { label: "First ever start: chat list shows (ms)", limit: 1_300 },
  "calm.first.accepted": { label: "First ever start: new chat accepted (ms)", limit: 1_450 },
  "calm.saved.list": { label: "Start: chat list shows (ms)", limit: 200 },
  "calm.saved.accepted": { label: "Start: new chat accepted (ms)", limit: 750 },
  "calm.closed.accepted": { label: "Back, socket closed: accepted (ms)", limit: 700 },
  "calm.silent.accepted": { label: "Back, socket silently dead: accepted (ms)", limit: 1_350 },
  "busy.first.accepted": { label: "Busy: first ever start: accepted (ms)", limit: 7_000 },
  "busy.saved.list": { label: "Busy: start: chat list shows (ms)", limit: 200 },
  "busy.saved.accepted": { label: "Busy: start: accepted (ms)", limit: 4_200 },
  "busy.closed.accepted": { label: "Busy: back, socket closed: accepted (ms)", limit: 3_400 },
  "busy.silent.accepted": {
    label: "Busy: back, socket silently dead: accepted (ms)",
    limit: 4_400,
  },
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

export const overLimit = (result: Result, limits = LIMITS) =>
  Object.keys(limits).filter((name) => !(median(valuesOf(result, name)) <= limits[name]!.limit));

export const table = (result: Result, limits = LIMITS) =>
  [
    Object.entries(result.size)
      .map(([name, value]) => `${name} ${value}`)
      .join(", "),
    result.machine,
    "",
    "| What | Median | Lowest to highest | Limit |",
    "| :-- | --: | --: | --: |",
    ...Object.entries(limits).map(([name, { label, limit }]) => {
      const values = valuesOf(result, name);
      return `| ${label} | ${median(values)} | ${Math.min(...values)} to ${Math.max(...values)} | ${limit} |`;
    }),
  ].join("\n");
