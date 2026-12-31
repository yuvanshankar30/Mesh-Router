import { MessageId, RunId } from "@meshrouter/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  observeTimelineRun,
  rememberTimelinePosition,
  saveTimelinePositions,
} from "./timelineScrollAnchoring";

it("keeps the reading position and the opened rows over a reload", async () => {
  const items = new Map<string, string>();
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  } as Storage;
  const position = {
    rowId: "row",
    offsetWithinRow: 12,
    scrollOffset: 340,
    atEnd: false,
    ordinal: 7,
    disclosures: {
      runs: { expandedRunIds: new Set([RunId.make("opened")]), autoExpandedRunId: null },
      workGroups: new Set(["group"]),
      attempts: new Set<never>(),
      workGroupState: {
        scrollPositions: new Map([["group", { entryId: "entry", offset: 3 }]]),
        expandedEntries: new Set(["entry"]),
      },
    },
  };
  rememberTimelinePosition("environment:thread", position, false);
  saveTimelinePositions(storage);

  vi.resetModules();
  vi.stubGlobal("window", { sessionStorage: storage, localStorage: storage });
  const reloaded = await import("./timelineScrollAnchoring");
  vi.unstubAllGlobals();
  expect(reloaded.readTimelinePosition("environment:thread")).toEqual(position);
  expect(items.size).toBe(0);
});

describe("observeTimelineRun", () => {
  const existing = {
    threadKey: "environment:thread",
    hydrated: true,
    runId: RunId.make("existing-run"),
    queued: false,
    messageId: MessageId.make("existing-message"),
  };
  const next = {
    ...existing,
    runId: RunId.make("new-run"),
    messageId: MessageId.make("new-message"),
  };

  it("does not mistake delayed hydration for a newly started turn", () => {
    const loading = { ...existing, hydrated: false, runId: null, messageId: null };
    const opened = observeTimelineRun(null, loading);
    const stillLoading = observeTimelineRun(opened.observation, loading);
    const hydrated = observeTimelineRun(stillLoading.observation, existing);
    expect(hydrated.anchorMessageId).toBeNull();
    expect(observeTimelineRun(hydrated.observation, next).anchorMessageId).toBe(next.messageId);
  });

  it("waits for a new run's user message and frames it only once", () => {
    const opened = observeTimelineRun(null, existing);
    const waiting = observeTimelineRun(opened.observation, { ...next, messageId: null });
    expect(waiting.anchorMessageId).toBeNull();
    const ready = observeTimelineRun(waiting.observation, next);
    expect(ready.anchorMessageId).toBe(next.messageId);
    expect(observeTimelineRun(ready.observation, next).anchorMessageId).toBeNull();
  });

  it("waits for a queued run to start before framing it", () => {
    const opened = observeTimelineRun(null, { ...existing, queued: true });
    expect(opened.anchorMessageId).toBeNull();
    expect(observeTimelineRun(opened.observation, existing).anchorMessageId).toBe(
      existing.messageId,
    );
  });
});
