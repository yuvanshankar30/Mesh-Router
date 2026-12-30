#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, t3code/no-global-process-runtime -- A script around files and child processes; it runs no Effect.
// The computer the iPhone UI tests talk to: a real MeshRouter server full of made-up chats, and a
// small page on localhost that the very long chat started.
//   node scripts/phone-tests/computer.ts --out FILE
// Writes FILE when everything is ready, then runs until SIGTERM or Ctrl-C.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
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
computer.env.T3CODE_ENVIRONMENT_LABEL = "Test computer";

/**
 * The server lists a local server under a chat when its process carries that chat's id, as
 * everything an agent starts does. So the page runs in the chat's project with that id set.
 */
async function startPage() {
  const project = NodePath.join(computer.data, "projects", "project-1");
  NodeFS.writeFileSync(NodePath.join(project, "dev-server.cjs"), DEV_SERVER);
  const child = NodeChildProcess.spawn(process.execPath, ["dev-server.cjs"], {
    cwd: project,
    env: { ...computer.env, T3CODE_THREAD_ID: LONG_THREAD_ID },
    stdio: ["pipe", "pipe", "inherit"],
  });
  cleanups.push(() => child.kill("SIGKILL"));
  let printed = "";
  child.stdout.on("data", (chunk) => (printed += chunk));
  return until("the page to listen", 30, async () =>
    printed.endsWith("\n") ? Number(printed) : undefined,
  );
}

async function main() {
  // A file from an earlier run would look like this one being ready.
  NodeFS.rmSync(out, { force: true });
  say("writing made-up chats...");
  // The last line says what was written; the lines before it are the database being set up.
  say((await computer.seed(40, 5, 30)).stdout.trim().split("\n").at(-1)!);
  computer.writeSettings();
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
  const pairing = await computer.t3("auth", "pairing", "create", "--ttl", "2h", "--json");
  const ready = {
    address: `127.0.0.1:${port}`,
    code: (JSON.parse(pairing.stdout) as { credential: string }).credential,
    pagePort,
    longChat: "The very long chat",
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
