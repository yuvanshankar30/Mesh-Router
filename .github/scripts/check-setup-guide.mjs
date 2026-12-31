// Runs `pnpm start` the way docs/guides/meshrouter-setup.md does, but on a new temporary folder and a
// free port, checks that the page answers, then stops it. Run it from apps/ai/meshrouter after the build.
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const START_LIMIT_MS = 120_000;
const STOP_LIMIT_MS = 20_000;
const windows = process.platform === "win32";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const get = (url) => fetch(url, { signal: AbortSignal.timeout(10_000) });

const home = await mkdtemp(join(tmpdir(), "meshrouter-guide-"));
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;

const server = spawn("pnpm start", {
  // Windows can only start pnpm.cmd through a shell.
  shell: true,
  // On macOS and Linux this makes a process group, so that stop() reaches the server under pnpm.
  detached: !windows,
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    MESHROUTER_HOME: home,
    MESHROUTER_HOST: "127.0.0.1",
    MESHROUTER_PORT: String(port),
    MESHROUTER_NO_BROWSER: "true",
    MESHROUTER_TELEMETRY_ENABLED: "false",
  },
});
let output = "";
let ended = false;
for (const stream of [server.stdout, server.stderr]) {
  stream.setEncoding("utf8");
  stream.on("data", (text) => (output += text));
}
server.on("error", (error) => (output += `${error}\n`));
const closed = new Promise((resolve) =>
  server.on("close", () => {
    ended = true;
    resolve();
  }),
);

async function waitForPage() {
  const deadline = Date.now() + START_LIMIT_MS;
  while (Date.now() < deadline) {
    if (ended) throw new Error("pnpm start ended before the page answered.");
    // The link is printed once the server is ready.
    if (/pairingUrl: http/.test(output)) return get(`${origin}/`);
    await sleep(500);
  }
  throw new Error(`pnpm start printed no pairingUrl link in ${START_LIMIT_MS / 1000} seconds.`);
}

async function checkPage() {
  const page = await waitForPage();
  const html = await page.text();
  if (page.status !== 200 || !html.includes("<title>MeshRouter</title>")) {
    throw new Error(`${origin}/ answered ${page.status} without the MeshRouter page.`);
  }
  const script = /<script type="module"[^>]* src="([^"]+)"/.exec(html)?.[1];
  if (!script) throw new Error("The page loads no app script.");
  const app = await get(new URL(script, origin));
  const type = app.headers.get("content-type") ?? "";
  if (app.status !== 200 || !type.includes("javascript")) {
    throw new Error(`The app script answered ${app.status} (${type}).`);
  }
}

function signalGroup(signal) {
  try {
    process.kill(-server.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

async function stop() {
  if (!ended && server.pid !== undefined) {
    if (windows) spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
    else signalGroup("SIGTERM");
    await Promise.race([closed, sleep(STOP_LIMIT_MS, undefined, { ref: false })]);
    if (!ended && !windows) signalGroup("SIGKILL");
  }
  const stillUp = await get(`${origin}/`).then(
    () => true,
    () => false,
  );
  if (stillUp) throw new Error(`The server still answers on port ${port}.`);
}

let failure;
for (const step of [checkPage, stop]) {
  try {
    await step();
  } catch (error) {
    failure ??= error;
  }
}
// The link lets a browser in, so it never goes in the log.
console.log(output.replace(/(https?:\/\/\S*?)[#?]\S*/g, "$1 (link hidden)"));
await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch((error) =>
  console.warn(`Could not delete ${home}: ${error.message}`),
);
if (failure) {
  console.error(`FAILED: ${failure.message}`);
  process.exit(1);
}
console.log(`OK: pnpm start answered on ${process.platform}, and stopped.`);
