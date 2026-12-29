#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-fetch, t3code/no-global-process-runtime -- A script around raw sockets, child processes and Chrome; it runs no Effect.
// Measures MeshRouter as a person meets it: Chrome, a local copy of the sign-in gate (the real
// Worker code in workerd) and a real server full of made-up chats with agents at work.
// See docs/operations/06_speed-check.md.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

import { LONG_THREAD_ID, PROVIDER_INSTANCE } from "./fixture.ts";
import { LIMITS, median, overLimit, table, type Result } from "./report.ts";

const { values: flags } = NodeUtil.parseArgs({
  options: {
    chats: { type: "string", default: "500" },
    projects: { type: "string", default: "25" },
    "long-turns": { type: "string", default: "400" },
    agents: { type: "string", default: "20" },
    rounds: { type: "string", default: "5" },
    window: { type: "string", default: "30" },
    chrome: { type: "string" },
    out: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const whole = (name: "chats" | "projects" | "long-turns" | "agents" | "rounds" | "window") => {
  const value = Number(flags[name]);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} takes a whole number`);
  return value;
};
const size = {
  chats: whole("chats"),
  projects: whole("projects"),
  longTurns: whole("long-turns"),
  agents: whole("agents"),
};
const rounds = whole("rounds");
const windowSeconds = whole("window");

const app = NodePath.resolve(import.meta.dirname, "../../..");
const gate = NodePath.resolve(app, "../gate");
const serverDir = NodePath.join(app, "apps/server");
const say = (text: string) => process.stderr.write(`${text}\n`);

// Undone in reverse order, on success, failure and Ctrl-C.
const cleanups: Array<() => unknown> = [];

const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "meshrouter-speed-"));
cleanups.push(() => {
  if (flags.keep) say(`kept ${home}`);
  else NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
});
const data = NodePath.join(home, "data");
const base = NodePath.join(data, "base");

/** Only node and git: the server must not find this computer's real agents or their sign-ins. */
const bin = NodePath.join(home, "bin");
NodeFS.mkdirSync(bin);
NodeFS.symlinkSync(process.execPath, NodePath.join(bin, "node"));
const env: Record<string, string> = {
  PATH: `${bin}:/usr/bin:/bin`,
  HOME: NodePath.join(home, "home"),
  TMPDIR: NodePath.join(home, "tmp"),
  T3CODE_TELEMETRY_ENABLED: "false",
  T3CODE_NO_BROWSER: "1",
  T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
  OTEL_SDK_DISABLED: "true",
  // Nothing here needs the internet, so requests to it fail at once instead of adding noise.
  NODE_USE_ENV_PROXY: "1",
  HTTP_PROXY: "http://127.0.0.1:9",
  HTTPS_PROXY: "http://127.0.0.1:9",
  NO_PROXY: "127.0.0.1,localhost",
};
NodeFS.mkdirSync(env.HOME!);
NodeFS.mkdirSync(env.TMPDIR!);

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const node = (args: ReadonlyArray<string>, cwd = serverDir) =>
  execFile(process.execPath, [...args], { cwd, env, maxBuffer: 64 * 1024 * 1024 });
const t3 = (...args: string[]) => node(["src/bin.ts", ...args, "--base-dir", base]);

async function until<A>(what: string, seconds: number, read: () => Promise<A | undefined>) {
  const deadline = Date.now() + seconds * 1_000;
  for (;;) {
    const value = await read().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Gave up after ${seconds} s: ${what}`);
    await NodeTimersPromises.setTimeout(200);
  }
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => resolve(port));
    });
  });

interface Traffic {
  /** Bytes toward the browser, and away from it, over plain requests. */
  httpDown: number;
  httpUp: number;
  socketDown: number;
  socketUp: number;
}

/** A TCP relay in front of `port` that counts the bytes really sent, after any compression. */
async function meter(port: number) {
  const seen: Traffic = { httpDown: 0, httpUp: 0, socketDown: 0, socketUp: 0 };
  const server = NodeNet.createServer((near) => {
    const far = NodeNet.connect(port, "127.0.0.1");
    let socket = false;
    near.on("data", (chunk) => {
      socket ||= /^GET [^\r]*\r\n(?:.*\r\n)*?upgrade: websocket\r\n/i.test(
        chunk.toString("latin1"),
      );
      seen[socket ? "socketUp" : "httpUp"] += chunk.byteLength;
    });
    far.on("data", (chunk) => {
      seen[socket ? "socketDown" : "httpDown"] += chunk.byteLength;
    });
    near.pipe(far);
    far.pipe(near);
    for (const [one, other] of [
      [near, far],
      [far, near],
    ] as const) {
      one.on("error", () => other.destroy());
      one.on("close", () => other.destroy());
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return {
    port: (server.address() as NodeNet.AddressInfo).port,
    read: (): Traffic => ({ ...seen }),
  };
}
const since = (before: Traffic, after: Traffic): Traffic => ({
  httpDown: after.httpDown - before.httpDown,
  httpUp: after.httpUp - before.httpUp,
  socketDown: after.socketDown - before.socketDown,
  socketUp: after.socketUp - before.socketUp,
});

function writeSettings() {
  NodeFS.writeFileSync(
    NodePath.join(base, "userdata/settings.json"),
    JSON.stringify({
      providerInstances: {
        [PROVIDER_INSTANCE]: {
          displayName: "Replay (made up)",
          driver: "acpRegistry",
          config: {
            source: "local",
            commandPath: process.execPath,
            commandArgs: [NodePath.join(serverDir, "scripts/dev-replay-agent.ts")],
          },
        },
      },
    }),
  );
}

async function startServer() {
  const port = await freePort();
  const log = NodeFS.openSync(NodePath.join(home, "server.log"), "w");
  const child = NodeChildProcess.spawn(
    process.execPath,
    ["src/bin.ts", "serve", "--base-dir", base, "--port", `${port}`, "--host", "127.0.0.1"],
    { cwd: serverDir, env, stdio: ["ignore", log, log] },
  );
  cleanups.push(async () => {
    const agents = descendants(child.pid!);
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      const gone = new Promise((resolve) => child.once("exit", resolve));
      await Promise.race([gone, NodeTimersPromises.setTimeout(15_000)]);
      child.kill("SIGKILL");
    }
    for (const pid of agents) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It ended with the server.
      }
    }
  });
  await until("the server to answer", 240, async () => {
    if (child.exitCode !== null) throw new Error("the server stopped");
    const response = await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`);
    return response.ok ? true : undefined;
  });
  return { port, pid: child.pid! };
}

/** Every process below `pid`. */
function descendants(pid: number): number[] {
  const rows = NodeChildProcess.execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const found = [pid];
  for (const parent of found)
    for (const [child, of] of rows) if (of === parent && child) found.push(child);
  return found.slice(1);
}

const residentMB = (pid: number) =>
  Math.round(
    Number(
      NodeChildProcess.execFileSync("ps", ["-o", "rss=", "-p", `${pid}`], { encoding: "utf8" }),
    ) / 1024,
  );

/** The gate as `wrangler.dev.jsonc` runs it, with one computer: the server above. */
async function startGate(computerPort: number, token: string) {
  const require = NodeModule.createRequire(NodePath.join(gate, "package.json"));
  const load = (name: string) => import(NodeURL.pathToFileURL(require.resolve(name)).href);
  const [{ build }, { Miniflare, convertV4MiniflareOptions }, { buildAssets }] = await Promise.all([
    load("esbuild"),
    load("miniflare"),
    import(NodeURL.pathToFileURL(NodePath.join(gate, "scripts/build-assets.mjs")).href),
  ]);
  const assets = NodePath.join(home, "assets");
  await buildAssets({ appDist: NodePath.join(app, "apps/web/dist"), out: assets });
  const worker = await build({
    entryPoints: [NodePath.join(gate, "src/dev.ts")],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2023",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:workers"],
    logLevel: "warning",
  });
  // The made-up settings of the dev gate. Only whole-line comments in that file.
  const dev = JSON.parse(
    NodeFS.readFileSync(NodePath.join(gate, "wrangler.dev.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""),
  ) as { vars: { GATE_SETTINGS: unknown } };
  const port = await freePort();
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port,
      workers: [
        {
          name: "gate",
          modules: true,
          script: worker.outputFiles[0].text,
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["no_websocket_standard_binary_type"],
          durableObjects: { GATE: { className: "Gate", useSQLite: true } },
          bindings: {
            GATE_SETTINGS: dev.vars.GATE_SETTINGS,
            DEV_COMPUTER_PC: `http://127.0.0.1:${computerPort}`,
            T3_TOKEN_PC: token,
          },
          assets: {
            directory: assets,
            binding: "ASSETS",
            run_worker_first: true,
            routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
            assetConfig: { html_handling: "none", not_found_handling: "none" },
          },
        },
      ],
    }),
  );
  cleanups.push(() => mf.dispose());
  await mf.ready;
  return port;
}

/** The dev gate takes unsigned tokens for the example addresses in the gate's config.ts. */
async function signIn(origin: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const idToken = `${part({ alg: "none" })}.${part({
    iss: "https://securetoken.google.com/demo-meshrouter",
    aud: "demo-meshrouter",
    sub: "speed-check",
    iat: now,
    exp: now + 3600,
    auth_time: now,
    email: "owner@kite.example",
    email_verified: true,
    firebase: { sign_in_provider: "google.com" },
  })}.`;
  const response = await fetch(`${origin}/gate/signin`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0]?.split("=")[1];
  if (response.status !== 204 || !cookie) throw new Error(`Sign-in answered ${response.status}`);
  return cookie;
}

async function startAgents(count: number) {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const project = NodePath.join(data, "projects", `project-${(index % size.projects) + 1}`);
    const args = ["thread", "start", project, "Start", "--title", `Working agent ${index + 1}`];
    args.push("--provider", PROVIDER_INSTANCE, "--model", "bench-stream", "--local", "--json");
    // The model list arrives in the background, so the first agent may have to ask again.
    const { stdout } = await until(`agent ${index + 1} to start`, 180, () => t3(...args));
    ids.push((JSON.parse(stdout) as { threadId: string }).threadId);
  }
  return ids;
}

const PROBE = `(() => {
  const probe = window.__speed = { keys: [], clickAt: null, opened: null, listed: null, long: null };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries())
      if (entry.name === "keydown") probe.keys.push(entry.duration);
  }).observe({ type: "event", durationThreshold: 16 });
  addEventListener("click", (event) => { probe.clickAt ??= event.timeStamp; }, true);
  const look = () => {
    if (probe.listed === null && document.querySelector("[data-thread-item]"))
      probe.listed = performance.now();
    if (probe.clickAt !== null && probe.opened === null &&
        location.pathname.endsWith(probe.long) && document.querySelector("[data-timeline-row-id]"))
      probe.opened = performance.now();
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

const row = (page: Page, threadId: string) =>
  page.locator(`[data-sidebar-row$=":${threadId}"]`).first();

/** Waits until the page's socket has been quiet, or steady while agents work, for two seconds. */
async function settle(read: () => Traffic) {
  let last = read();
  for (let step = 0; step < 15; step++) {
    await NodeTimersPromises.setTimeout(1_000);
    const next = read();
    const { httpDown, socketDown } = since(last, next);
    last = next;
    if (httpDown + socketDown < 50_000 && step > 0) return;
  }
}

async function measure(browser: Browser, origin: string, cookie: string, working: string[]) {
  const near = await meters.browser.read();
  const far = await meters.computer.read();
  const context: BrowserContext = await browser.newContext({
    viewport: { width: 1512, height: 900 },
    // Playwright's waits use eval in the page, which the gate's policy refuses.
    bypassCSP: true,
  });
  try {
    await context.addCookies([
      { name: "mr_session", value: cookie, domain: "127.0.0.1", path: "/", httpOnly: true },
    ]);
    await context.addInitScript(PROBE);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    let requests = 0;
    cdp.on("Network.requestWillBeSent", () => requests++);

    // First load, with nothing stored in the browser.
    await page.goto(origin, { waitUntil: "commit" });
    await page.waitForFunction("window.__speed?.listed != null", undefined, { timeout: 120_000 });
    const loadMs = await page.evaluate<number>("window.__speed.listed");
    await settle(meters.computer.read);
    const firstNear = since(near, meters.browser.read());
    const firstFar = since(far, meters.computer.read());
    const firstRequests = requests;
    if (shots) await page.screenshot({ path: NodePath.join(shots, "home.png") });

    // Home, with every agent working and no chat open.
    const homeBefore = meters.computer.read();
    await NodeTimersPromises.setTimeout(windowSeconds * 1_000);
    const homeTraffic = since(homeBefore, meters.computer.read());

    // The very long chat.
    const openBefore = meters.computer.read();
    await page.evaluate(`window.__speed.long = ${JSON.stringify(LONG_THREAD_ID)}`);
    const long = row(page, LONG_THREAD_ID);
    await long.scrollIntoViewIfNeeded({ timeout: 30_000 });
    await page.evaluate("window.__speed.clickAt = null");
    await long.click();
    await page.waitForFunction("window.__speed.opened != null", undefined, { timeout: 60_000 });
    const openMs = await page.evaluate<number>("window.__speed.opened - window.__speed.clickAt");
    await settle(meters.computer.read);
    const openTraffic = since(openBefore, meters.computer.read());
    if (shots) await page.screenshot({ path: NodePath.join(shots, "long.png") });

    // Typing in it.
    const composer = page.locator('.ProseMirror[contenteditable="true"]').first();
    await composer.click({ timeout: 30_000 });
    await page.evaluate("window.__speed.keys.length = 0");
    const typed = "please check the helper";
    for (const key of typed) {
      await page.keyboard.press(key === " " ? "Space" : key);
      await NodeTimersPromises.setTimeout(120);
    }
    await NodeTimersPromises.setTimeout(500);
    const slow = await page.evaluate<number[]>("window.__speed.keys");
    // The browser reports no key faster than 16 ms.
    const keys = [...slow, ...Array<number>(Math.max(0, typed.length - slow.length)).fill(16)];
    keys.sort((a, b) => a - b);

    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    const heap = await cdp.send("Runtime.getHeapUsage");
    const dom = await cdp.send("Memory.getDOMCounters");

    // One of the working chats, streaming.
    await row(page, working[0]!).click();
    await page.waitForTimeout(3_000);
    const watchBefore = meters.computer.read();
    await NodeTimersPromises.setTimeout(windowSeconds * 1_000);
    const watchTraffic = since(watchBefore, meters.computer.read());
    if (shots) await page.screenshot({ path: NodePath.join(shots, "working.png") });
    shots = undefined;

    const perMinute = (bytes: number) => Math.round(((bytes / windowSeconds) * 60) / 1_000);
    const down = (traffic: Traffic) => traffic.httpDown + traffic.socketDown;
    const reading: Record<string, number> = {
      firstLoadMs: Math.round(loadMs),
      firstLoadRequests: firstRequests,
      firstLoadBrowserKB: Math.round(down(firstNear) / 1_000),
      firstLoadComputerHttpKB: Math.round(firstFar.httpDown / 1_000),
      firstLoadComputerSocketKB: Math.round(firstFar.socketDown / 1_000),
      openLongMs: Math.round(openMs),
      openLongHttpKB: Math.round(openTraffic.httpDown / 1_000),
      openLongSocketKB: Math.round(openTraffic.socketDown / 1_000),
      typingMedianMs: median(keys),
      typingWorstMs: keys.at(-1) ?? 0,
      pageHeapMB: Math.round(heap.usedSize / 1e6),
      pageDomNodes: dom.nodes,
      homeKBPerMinute: perMinute(down(homeTraffic)),
      watchKBPerMinute: perMinute(down(watchTraffic)),
      serverMB: residentMB(server.pid),
    };
    return reading;
  } finally {
    await context.close();
  }
}

let shots: string | undefined;
let meters!: Record<"browser" | "computer", Awaited<ReturnType<typeof meter>>>;
let server!: Awaited<ReturnType<typeof startServer>>;

async function main() {
  if (process.platform === "win32")
    throw new Error("Speed check needs macOS or Linux: it reads processes with ps.");
  if (!NodeFS.existsSync(NodePath.join(app, "apps/web/dist/index.html")))
    throw new Error('Build the app first: "pnpm exec vp build" in apps/web.');
  say("writing made-up chats...");
  const quiet = size.chats - size.agents;
  if (quiet < 1) throw new Error("--chats must be more than --agents");
  const seeded = await node(
    [
      NodePath.join(import.meta.dirname, "seed.ts"),
      data,
      `${quiet}`,
      `${size.projects}`,
      `${size.longTurns}`,
    ],
    app,
  );
  say(seeded.stdout.trim());
  writeSettings();

  say("starting the server and the gate...");
  server = await startServer();
  const issued = await t3(
    "auth",
    "session",
    "issue",
    "--label",
    "gate",
    "--ttl",
    "2h",
    "--token-only",
  );
  const computer = await meter(server.port);
  const gatePort = await startGate(computer.port, issued.stdout.trim());
  meters = { computer, browser: await meter(gatePort) };
  const origin = `http://127.0.0.1:${meters.browser.port}`;
  const cookie = await signIn(origin);

  say(`starting ${size.agents} agents...`);
  const working = await startAgents(size.agents);

  const browser = await chromium.launch({
    ...(flags.chrome ? { executablePath: flags.chrome } : { channel: "chrome" }),
    // A fresh profile, and no way out of this computer.
    args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"],
  });
  cleanups.push(() => browser.close());

  const out = flags.out ? NodePath.resolve(flags.out) : undefined;
  if (out) NodeFS.mkdirSync(out, { recursive: true });
  shots = out;
  const readings: Array<Record<string, number>> = [];
  for (let round = 1; round <= rounds; round++) {
    say(`round ${round} of ${rounds}, load ${NodeOS.loadavg()[0]!.toFixed(1)}`);
    readings.push(await measure(browser, origin, cookie, working));
  }
  const { stdout } = await t3("thread", "show", working.at(-1)!, "--messages", "0", "--json");
  const status = (JSON.parse(stdout) as { thread: { status: string } }).thread.status;
  if (status !== "running")
    throw new Error(`The agents stopped early (${status}): use fewer rounds.`);

  const result: Result = {
    size: { ...size, rounds, windowSeconds },
    machine: `${NodeOS.cpus()[0]?.model}, ${Math.round(NodeOS.totalmem() / 2 ** 30)} GB, load ${NodeOS.loadavg()[0]!.toFixed(1)}`,
    readings,
  };
  if (out)
    NodeFS.writeFileSync(NodePath.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`${table(result)}\n`);
  const over = overLimit(result);
  for (const name of over) say(`over its limit: ${name} (${LIMITS[name]?.limit})`);
  if (over.length > 0) process.exitCode = 1;
}

let stopping: Promise<void> | undefined;
const stop = () =>
  (stopping ??= (async () => {
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        say(`cleanup: ${String(error)}`);
      }
    }
  })());
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => void stop().then(() => process.exit(130)));

try {
  await main();
} catch (error) {
  const log = NodePath.join(home, "server.log");
  if (NodeFS.existsSync(log)) say(NodeFS.readFileSync(log, "utf8").slice(-2_000));
  say(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
} finally {
  await stop();
}
