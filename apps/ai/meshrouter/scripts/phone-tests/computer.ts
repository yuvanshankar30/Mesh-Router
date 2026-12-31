#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, meshrouter/no-global-process-runtime -- A script around files and child processes; it runs no Effect.
// The computer the iPhone UI tests talk to: a real MeshRouter server full of made-up chats, a small
// page on localhost that the very long chat started, and made-up accounts with usage limits.
//   node scripts/phone-tests/computer.ts --out FILE
// Writes FILE when everything is ready, then runs until SIGTERM or Ctrl-C.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeStreamConsumers from "node:stream/consumers";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import {
  cleanups,
  createComputer,
  isStopping,
  say,
  stop,
  until,
} from "../metrics/gate/computer.ts";
import { LONG_THREAD_ID } from "../metrics/gate/fixture.ts";

const { values: flags } = NodeUtil.parseArgs({
  options: { out: { type: "string" } },
});
if (!flags.out) throw new Error("--out FILE is needed");
const out = NodePath.resolve(flags.out);
if (process.platform === "win32") throw new Error("Phone tests need macOS or Linux.");

/** The page "Open localhost" shows. It stops by itself if this script is killed. */
const DEV_SERVER = `
const page = \`<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Test page</title>
<style>
  body { font: 24px system-ui; margin: 20px; }
  button { font: inherit; width: 100%; padding: 20px; }
</style>
<h1>Test page</h1>
<button onclick="document.querySelector('p').textContent = 'Button works'">Tap me</button>
<p></p>
\`;
const server = require("node:http").createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(page);
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
process.stdin.on("end", () => process.exit()).resume();
`;

const computer = createComputer("meshrouter-phone-");
// Pictures of the app show it, and without this it is the real name of this computer.
const computerName = "Test computer";
computer.env.MESHROUTER_ENVIRONMENT_LABEL = computerName;

/**
 * The server lists a local server under a chat when its process carries that chat's id, as
 * everything an agent starts does. So the page runs in the chat's project with that id set.
 */
async function startPage() {
  const project = NodePath.join(computer.data, "projects", "project-1");
  NodeFS.writeFileSync(NodePath.join(project, "dev-server.cjs"), DEV_SERVER);
  const child = NodeChildProcess.spawn(process.execPath, ["dev-server.cjs"], {
    cwd: project,
    env: { ...computer.env, MESHROUTER_THREAD_ID: LONG_THREAD_ID },
    stdio: ["pipe", "pipe", "inherit"],
  });
  cleanups.push(() => child.kill("SIGKILL"));
  let printed = "";
  child.stdout.on("data", (chunk) => (printed += chunk));
  return until("the page to listen", 30, async () =>
    printed.endsWith("\n") ? Number(printed) : undefined,
  );
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Usage of the made-up accounts: plenty left, little left and almost nothing left. */
const ACCOUNTS = [
  { id: "claude-1", provider: "claude", email: "alex@example.com", session: 20, week: 38 },
  { id: "claude-2", provider: "claude", email: "sam@example.com", session: 64, week: 95 },
  { id: "codex-1", provider: "codex", email: "alex@example.com", session: 78, week: 41 },
];

/** What the provider itself would answer about an account's limits. */
function accountUsage({ provider, session, week }: (typeof ACCOUNTS)[number]) {
  const sessionEnds = Date.now() + 190 * MINUTE;
  const weekEnds = Date.now() + 2 * DAY + 240 * MINUTE;
  if (provider === "claude") {
    const window = (used: number, ends: number) => ({
      utilization: used,
      resets_at: new Date(ends).toISOString(),
    });
    return { five_hour: window(session, sessionEnds), seven_day: window(week, weekEnds) };
  }
  const window = (used: number, ends: number, length: number) => ({
    used_percent: used,
    reset_at: Math.round(ends / 1000),
    limit_window_seconds: length / 1000,
  });
  return {
    plan_type: "plus",
    rate_limit: {
      primary_window: window(session, sessionEnds, 300 * MINUTE),
      secondary_window: window(week, weekEnds, 7 * DAY),
    },
  };
}

/** Stands in for a CLIProxyAPI hub, so the Usage tab has limits to draw without a real account. */
async function startUsageHub() {
  const hub = NodeHttp.createServer(async (request, response) => {
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const { pathname } = new URL(request.url!, "http://127.0.0.1");
    if (pathname === "/v0/management/auth-files") {
      const files = ACCOUNTS.map(({ id, provider, email }) => ({
        id,
        auth_index: id,
        provider,
        email,
      }));
      return answer(200, { files });
    }
    if (pathname !== "/v0/management/api-call") return answer(404, {});
    const call = JSON.parse(await NodeStreamConsumers.text(request)) as {
      auth_index: string;
      url: string;
    };
    const account = ACCOUNTS.find(({ id }) => id === call.auth_index);
    if (!account || !call.url.endsWith("/usage"))
      return answer(200, { status_code: 404, body: "" });
    answer(200, { status_code: 200, body: JSON.stringify(accountUsage(account)) });
  });
  cleanups.push(() => hub.close());
  await new Promise<void>((resolve) => hub.listen(0, "127.0.0.1", resolve));
  return (hub.address() as NodeNet.AddressInfo).port;
}

/** Adds the made-up hub to the settings that every made-up computer gets. */
function addUsageHub(port: number) {
  const file = NodePath.join(computer.base, "userdata/settings.json");
  const settings = JSON.parse(NodeFS.readFileSync(file, "utf8")) as object;
  const hub = {
    kind: "cliproxy",
    label: "Made-up hub",
    url: `http://127.0.0.1:${port}`,
    managementKey: "made-up",
  };
  NodeFS.writeFileSync(file, JSON.stringify({ ...settings, usageLimitSources: { hub } }));
}

async function main() {
  // A file from an earlier run would look like this one being ready.
  NodeFS.rmSync(out, { force: true });
  say("writing made-up chats...");
  // The last line says what was written; the lines before it are the database being set up.
  say((await computer.seed(40, 5, 30)).stdout.trim().split("\n").at(-1)!);
  computer.writeSettings();
  addUsageHub(await startUsageHub());
  // Before the server: it looks for agents' servers when first asked, not all the time.
  const pagePort = await startPage();
  // lsof, which the server uses to find local servers, is in /usr/sbin on macOS.
  computer.env.PATH += ":/usr/sbin";
  say("starting the server...");
  const { port, child } = await computer.startServer();
  child.once("exit", async () => {
    // Ctrl-C reaches the server too; wait to see whether this script is stopping.
    await NodeTimersPromises.setTimeout(500);
    if (!isStopping()) await fail(new Error("the server stopped"));
  });
  // The same access as "Connect a phone" in the Mac app, good for two hours.
  const pairing = await computer.meshrouter("auth", "pairing", "create", "--ttl", "2h", "--json");
  const ready = {
    address: `127.0.0.1:${port}`,
    code: (JSON.parse(pairing.stdout) as { credential: string }).credential,
    pagePort,
    computer: computerName,
    // Titles that ../metrics/gate/seed.ts writes.
    longChat: "The very long chat",
    changedChat: "Add retry on a lost connection 2",
    failedChat: "Rename date parsing 4",
  };
  NodeFS.writeFileSync(`${out}.tmp`, `${JSON.stringify(ready)}\n`, { mode: 0o600 });
  NodeFS.renameSync(`${out}.tmp`, out);
  process.stdout.write("ready\n");
}

async function fail(error: unknown) {
  if (isStopping()) return;
  // Without the codes to connect, which the server prints when it starts.
  if (NodeFS.existsSync(computer.serverLog))
    say(
      NodeFS.readFileSync(computer.serverLog, "utf8")
        .split("\n")
        .filter((line) => line.trim() && !/token|pair|[█▀▄]/i.test(line))
        .slice(-50)
        .join("\n"),
    );
  say(error instanceof Error ? (error.stack ?? error.message) : String(error));
  await stop();
  process.exit(1);
}

// The server and the page keep this script running until one of these arrives.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => void stop().then(() => process.exit(0)));

try {
  await main();
} catch (error) {
  await fail(error);
}
