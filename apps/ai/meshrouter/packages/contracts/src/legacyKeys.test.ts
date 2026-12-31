import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { DesktopBackendBootstrap } from "./desktopBootstrap.ts";
import {
  OLD_HOME_KEY,
  OLD_OWN_COST_KEY,
  OLD_OWN_STORAGE_KEY,
  OLD_OWN_TOTAL_KEY,
} from "./legacyNames.ts";
import { HostDiskSnapshot, ResourceTelemetryGroups } from "./resourceTelemetry.ts";
import { UsageBucket } from "./usage.ts";

// The keys older computers, phones and desktop apps send and read.
const roundTrips = <A, I>(schema: Schema.Codec<A, I>, sent: unknown): A => {
  const decoded = Schema.decodeUnknownSync(schema)(sent);
  expect(Schema.encodeSync(schema)(decoded)).toEqual(sent);
  return decoded;
};

const aggregate = {
  processCount: 1,
  currentCpuPercent: 1,
  cpuTimeMs: 1,
  currentRssBytes: 1,
  peakRssBytes: 1,
  ioReadBytes: 1,
  ioWriteBytes: 1,
  ioReadBytesPerSecond: 1,
  ioWriteBytesPerSecond: 1,
  processStarts: 1,
  processExits: 0,
};

describe("fields with a name from before", () => {
  it("keep it between computers", () => {
    expect(
      roundTrips(HostDiskSnapshot, {
        mount: "/",
        freeBytes: 1,
        totalBytes: 2,
        [OLD_OWN_STORAGE_KEY]: true,
      }).isMeshStorage,
    ).toBe(true);
    roundTrips(ResourceTelemetryGroups, {
      backend: aggregate,
      electron: aggregate,
      monitor: aggregate,
      [OLD_OWN_TOTAL_KEY]: aggregate,
    });
    expect(
      roundTrips(UsageBucket, {
        day: "2026-01-02",
        provider: "codex",
        model: "gpt",
        totals: {
          uncachedInputTokens: 1,
          cachedInputTokens: 1,
          cacheCreationTokens: 1,
          outputTokens: 1,
          reasoningTokens: 0,
        },
        costUsd: 2,
        [OLD_OWN_COST_KEY]: 1,
        cacheSavingsUsd: 0,
        costSource: "modelPriced",
        records: 1,
        unpricedRecords: 0,
        sessions: 1,
      }).meshCostUsd,
    ).toBe(1);
  });

  it("keep it between the desktop app and its server", () => {
    expect(
      roundTrips(DesktopBackendBootstrap, {
        mode: "desktop",
        noBrowser: true,
        port: 4888,
        [OLD_HOME_KEY]: "/home/me/data",
        host: "127.0.0.1",
        desktopBootstrapToken: "test",
        tailscaleServeEnabled: false,
        tailscaleServePort: 443,
      }).meshHome,
    ).toBe("/home/me/data");
  });
});
