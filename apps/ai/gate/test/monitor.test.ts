import { describe, expect, it, vi } from "vitest";
import {
  monitorBatch,
  monitorStep,
  runScheduledMonitor,
  sendAlert,
  siteReachable,
  webhookAddress,
  type MonitorState,
} from "../src/monitor.ts";

describe("monitor transitions", () => {
  it("requires two misses and reports recovery once, even across restarts", async () => {
    let stored: MonitorState | undefined;
    let now = Date.parse("2026-01-01T00:00:00Z");
    const receiver = vi.fn(async (_message: string) => true);
    const poll = async (reachable: boolean) => {
      await monitorStep(
        stored,
        reachable,
        now,
        "PC",
        async (state) => {
          // Round trip through storage on every step; no object identity across runs.
          stored = JSON.parse(JSON.stringify(state)) as MonitorState;
        },
        receiver,
      );
      now += 5 * 60_000;
    };
    await poll(true);
    await poll(false);
    await poll(true);
    await poll(false);
    expect(receiver).not.toHaveBeenCalled();
    await poll(false);
    await poll(false);
    expect(receiver.mock.calls).toEqual([["PC can't be reached since 2026-01-01T00:15:00.000Z."]]);
    await poll(true);
    await poll(true);
    expect(receiver.mock.calls).toEqual([
      ["PC can't be reached since 2026-01-01T00:15:00.000Z."],
      ["PC can be reached again since 2026-01-01T00:30:00.000Z."],
    ]);
  });

  it("retries a failed delivery without repeating an acknowledged alert", async () => {
    let state: MonitorState | undefined;
    const save = async (next: MonitorState) => {
      state = next;
    };
    const deliver = vi.fn(async (_message: string) => true).mockResolvedValueOnce(false);
    await monitorStep(state, false, 0, "Site", save, deliver);
    await monitorStep(state, false, 300_000, "Site", save, deliver);
    await monitorStep(state, false, 600_000, "Site", save, deliver);
    await monitorStep(state, false, 900_000, "Site", save, deliver);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver.mock.calls[0]).toEqual(deliver.mock.calls[1]);
  });
});

describe("webhooks", () => {
  it.each([
    ["ntfy", "https://ntfy.sh/example-topic", "PC can't be reached"],
    [
      "slack",
      "https://hooks.slack.com/services/EXAMPLE/EXAMPLE/EXAMPLE",
      JSON.stringify({ text: "PC can't be reached", mrkdwn: false }),
    ],
    [
      "discord",
      "https://discord.com/api/webhooks/123/example",
      JSON.stringify({ content: "PC can't be reached", allowed_mentions: { parse: [] } }),
    ],
  ] as const)("sends the %s format to a fake receiver only", async (format, url, body) => {
    const receiver = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    expect(
      await sendAlert(format, webhookAddress(format, url)!, "PC can't be reached", receiver),
    ).toBe(true);
    expect(receiver).toHaveBeenCalledWith(
      new URL(url),
      expect.objectContaining({ method: "POST", redirect: "manual", body }),
    );
  });

  it("refuses wrong hosts or credentials and never follows a redirect", async () => {
    expect(webhookAddress("ntfy", undefined)).toBeNull();
    expect(webhookAddress("ntfy", "https://ntfy.sh.example.com/topic")).toBeNull();
    expect(webhookAddress("ntfy", "https://user@ntfy.sh/topic")).toBeNull();
    const receiver = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 302 }));
    expect(
      await sendAlert("ntfy", new URL("https://ntfy.sh/example-topic"), "Site", receiver),
    ).toBe(false);
    receiver.mockRejectedValueOnce(new Error("sensitive address"));
    expect(
      await sendAlert("ntfy", new URL("https://ntfy.sh/example-topic"), "Site", receiver),
    ).toBe(false);
  });
});

describe("site check", () => {
  it("requires the actual signed-out page and treats errors as unreachable", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('<meta name="gate-config" content="{}">'))
      .mockResolvedValueOnce(new Response("site unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response("some other page"))
      .mockResolvedValueOnce(new Response('<meta name="gate-config" content="{{CONFIG}}">'))
      .mockRejectedValueOnce(new Error("connection refused"));
    const origin = "https://example.com";
    expect(await siteReachable(origin, request)).toBe(true);
    for (let i = 0; i < 4; i++) expect(await siteReachable(origin, request)).toBe(false);
  });
});

it("keeps a failed outage queued through recovery and process restarts", async () => {
  let saved: string | undefined;
  const receiver = vi
    .fn(async (_message: string) => true)
    .mockRejectedValueOnce(new Error("private"));
  const poll = (reachable: boolean, now: number) =>
    monitorStep(
      saved === undefined ? undefined : JSON.parse(saved),
      reachable,
      now,
      "PC",
      async (state) => {
        saved = JSON.stringify(state);
      },
      receiver,
    );
  await poll(false, 0);
  await poll(false, 300_000);
  await poll(true, 300_001);
  await poll(true, 600_000);
  await poll(true, 900_000);
  await poll(true, 1_200_000);
  expect(receiver.mock.calls).toEqual([
    ["PC can't be reached since 1970-01-01T00:00:00.000Z."],
    ["PC can't be reached since 1970-01-01T00:00:00.000Z."],
    ["PC can be reached again since 1970-01-01T00:05:00.001Z."],
  ]);
});

it("deduplicates cron slots across restarts and continues without an alarm", () => {
  const first = monitorBatch(undefined, 300_000, 23)!;
  expect(first.indices).toHaveLength(20);
  const saved = JSON.stringify(first.next);
  expect(monitorBatch(JSON.parse(saved), 300_100, 23)).toBeNull();
  expect(monitorBatch(JSON.parse(saved), 0, 23)).toBeNull();
  const next = monitorBatch(JSON.parse(saved), 1_200_000, 23)!;
  expect(next.indices.slice(0, 4)).toEqual([20, 21, 22, 0]);
});

it("does not start a Durable Object when disabled or replay late scheduled ticks", async () => {
  const start = vi.fn(async (_time: number) => {});
  const monitoring = { format: "ntfy", webhookSecret: "MONITOR_WEBHOOK" } as const;
  const secret = "https://ntfy.sh/example";
  await runScheduledMonitor(undefined, secret, 300_000, 300_020, start);
  await runScheduledMonitor(monitoring, undefined, 300_000, 300_020, start);
  await runScheduledMonitor(monitoring, secret, 300_000, 600_020, start);
  expect(start).not.toHaveBeenCalled();
  await runScheduledMonitor(monitoring, secret, 600_000, 600_020, start);
  expect(start.mock.calls).toEqual([[600_000]]);
});
