import { rm } from "node:fs/promises";
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fixtureAssets,
  gateOptions,
  idToken,
  type Options,
  ORIGIN,
  SETTINGS,
  startGate,
} from "./harness.ts";

/** What one start, save or connection costs of the free plan's rows. */
describe("the rows of the free plan", () => {
  let assets: Awaited<ReturnType<typeof fixtureAssets>>;
  let mf: Miniflare;
  let options: Options;
  let cookie = "";

  beforeAll(async () => {
    assets = await fixtureAssets();
  });
  afterAll(async () => {
    await rm(assets.dir, { recursive: true, force: true });
  });

  const call = (path: string, init: Parameters<Miniflare["dispatchFetch"]>[1] = {}) =>
    mf.dispatchFetch(ORIGIN + path, {
      ...init,
      headers: {
        cookie,
        origin: ORIGIN,
        "cf-connecting-ip": "203.0.113.5",
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  const meter = async <T = { read: number; written: number }>(what = "take") =>
    (await (await call(`/__meter/${what}`)).json()) as T;
  const post = (path: string, body: unknown) =>
    call(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  /** A new gate, signed in. */
  async function start() {
    cookie = "";
    options = { assetsDir: assets.out, entry: "test/meter.ts" };
    mf = await startGate(options);
    const response = await post("/gate/signin", { idToken: await idToken() });
    expect(response.status).toBe(204);
    cookie = response.headers.get("set-cookie")!.split(";")[0]!;
    await meter();
  }

  const row = (sessionId: string, title = "Chat") => ({
    sessionId,
    computer: "pc",
    title,
    status: "ready",
    provider: "claude",
    accountLabel: "",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: new Date().toISOString(),
    summary: "",
  });
  const save = async (...rows: ReturnType<typeof row>[]) =>
    expect((await post("/gate/saved", { upsert: rows })).status).toBe(204);

  it("starts again without writing or reading the saved list while the settings stay", async () => {
    await start();
    await meter("seed?count=2000");
    await meter();

    await mf.setOptions(await gateOptions(options));
    const again = await meter();
    expect(again.written).toBe(0);
    expect(again.read).toBeLessThan(50);

    // Changed settings are still acted on: the computer is gone, and so are its rows.
    const computers = SETTINGS.computers.filter(({ id }) => id !== "pc");
    const bindings = { GATE_SETTINGS: { ...SETTINGS, computers } };
    await mf.setOptions(await gateOptions({ ...options, bindings }));
    expect(await meter<string[]>("kept")).toEqual([]);
    await mf.dispose();
  });

  it("saves a chat again for one row written, and without reading all the others", async () => {
    await start();
    await meter("seed?count=2000");
    await save(row("s1999", "one"));
    await meter();

    await save(row("s1999", "two"));
    const cost = await meter();
    // The chat's row and the limit's count.
    expect(cost.written).toBe(2);
    expect(cost.read).toBeLessThan(50);
    await mf.dispose();
  });

  it("still lets the oldest rows go once a person has too many", async () => {
    await start();
    await meter("seed?count=4998");
    await save(row("a"));
    expect(await meter<string[]>("kept")).toHaveLength(4999);

    await save(row("b"), row("c"), row("d"));
    let kept = await meter<string[]>("kept");
    expect(kept).toHaveLength(5000);
    expect(kept.slice(0, 2)).toEqual(["s2", "s3"]);

    await save(row("e"));
    kept = await meter<string[]>("kept");
    expect(kept).toHaveLength(5000);
    expect(kept[0]).toBe("s3");
    await mf.dispose();
  });

  it("saves for few rows once a person has as many as may be kept", async () => {
    await start();
    await meter("seed?count=5000");
    await save(row("s4999", "one"));
    await meter();

    await save(row("s4999", "two"));
    expect((await meter()).read).toBeLessThan(50);

    // A new chat pushes the oldest out: finding it reads them all, once to sort and once to delete.
    await save(row("new"));
    expect((await meter()).read).toBeLessThan(10_100);
    expect(await meter<string[]>("kept")).toHaveLength(5000);
    await mf.dispose();
  });

  it("sets no second alarm for a later connection", async () => {
    await start();
    const connect = async () => {
      const response = await call("/env/pc/ws", { headers: { upgrade: "websocket" } });
      expect(response.status).toBe(101);
      response.webSocket!.accept();
      return response.webSocket!;
    };
    const first = await connect();
    expect((await meter()).written).toBe(1);
    const second = await connect();
    expect((await meter()).written).toBe(0);
    first.close(1000);
    second.close(1000);
    await mf.dispose();
  });
});
