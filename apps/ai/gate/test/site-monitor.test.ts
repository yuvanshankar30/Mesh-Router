import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { checkSite } from "../../ops/site-monitor.mts";
import type { Settings } from "../src/settings.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "site-monitor-"));
  dirs.push(dir);
  const settings: Settings = {
    origin: "https://live.example.net",
    workerName: "example-live",
    firebase: { projectId: "example", apiKey: "example", authDomain: "live.example.net" },
    allowedEmails: ["test@example.net"],
    computers: [{ id: "pc", label: "PC", vpcServiceId: "example-vpc" }],
    monitoring: { format: "ntfy", webhookSecret: "MONITOR_WEBHOOK" },
  };
  const stateFile = path.join(dir, "live.json");
  const secret = "https://ntfy.sh/example-only";
  let local = true;
  let site = true;
  const messages: string[] = [];
  const request = vi.fn<typeof fetch>(async (input, init) => {
    if (!local) throw new Error("network down");
    if (String(input) === secret) {
      messages.push(String(init?.body));
      return new Response(null, { status: 204 });
    }
    if (String(input) === `${settings.origin}/`)
      return site
        ? new Response('<meta name="gate-config" content="{}">')
        : new Response(null, { status: 503 });
    return new Response(null, { status: 204 });
  });
  const run = (now: number, chosen = settings, address = secret) =>
    checkSite({ settings: chosen, now, stateFile, secret: address, request });
  return {
    dir,
    settings,
    run,
    request,
    messages,
    local: (up: boolean) => {
      local = up;
    },
    site: (up: boolean) => {
      site = up;
    },
  };
}

it("ignores local internet loss and reports a confirmed outage and recovery once", async () => {
  const f = await fixture();
  await f.run(0);
  f.local(false);
  f.site(false);
  await f.run(300_000);
  await f.run(600_000);
  f.local(true);
  f.site(true);
  await f.run(900_000);
  expect(f.messages).toEqual([]);
  f.site(false);
  await f.run(1_200_000);
  await Promise.all([f.run(1_500_000), f.run(1_500_001)]);
  f.site(true);
  await f.run(1_800_000);
  await f.run(2_100_000);
  expect(f.messages).toEqual([
    expect.stringContaining("example-live: Site can't be reached"),
    expect.stringContaining("example-live: Site can be reached again"),
  ]);
});

it("does no I/O while off and refuses state from another site", async () => {
  const f = await fixture();
  await f.run(0, { ...f.settings, monitoring: undefined });
  await f.run(0, f.settings, "");
  expect(f.request).not.toHaveBeenCalled();
  expect(await readdir(f.dir)).toEqual([]);
  await f.run(0);
  await expect(f.run(300_000, { ...f.settings, workerName: "example-test" })).rejects.toThrow(
    "Could not read monitor state for this site.",
  );
  expect(f.request).toHaveBeenCalledTimes(1);
});

it("the Node entry point stays quiet when off and hides invalid secret contents", async () => {
  const f = await fixture();
  const config = path.join(f.dir, "settings.json");
  const state = path.join(f.dir, "state.json");
  const secretFile = path.join(f.dir, "receiver.txt");
  const secret = "https://private-receiver.example.net/example-only";
  await writeFile(secretFile, secret);
  const script = fileURLToPath(new URL("../../ops/check-site.mjs", import.meta.url));
  const run = () =>
    spawnSync(process.execPath, [script, state, secretFile], {
      env: { ...process.env, MESHROUTER_SETTINGS: config },
      encoding: "utf8",
    });

  await writeFile(config, JSON.stringify({ ...f.settings, monitoring: undefined }));
  const off = run();
  expect(off.status).toBe(0);
  expect(off.stdout + off.stderr).toBe("");
  expect((await readdir(f.dir)).sort()).toEqual(["receiver.txt", "settings.json"]);

  await writeFile(config, JSON.stringify(f.settings));
  const invalid = run();
  expect(invalid.status).toBe(1);
  expect(invalid.stdout + invalid.stderr).not.toContain(secret);
});
