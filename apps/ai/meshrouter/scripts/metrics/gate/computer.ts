// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-fetch -- Helpers for scripts around raw sockets and child processes; they run no Effect.
// A made-up computer for scripts: a temporary MeshRouter home, made-up chats from seed.ts, the
// replay agent and a real server. Used by gate-metrics.ts and ../../phone-tests/computer.ts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import { PROVIDER_INSTANCE } from "./fixture.ts";
import { OLD_WELL_KNOWN } from "@meshrouter/contracts/legacyNames";

export const app = NodePath.resolve(import.meta.dirname, "../../..");
const serverDir = NodePath.join(app, "apps/server");
export const say = (text: string) => process.stderr.write(`${text}\n`);

/** Undone in reverse order, on success, failure and Ctrl-C. */
export const cleanups: Array<() => unknown> = [];

let stopping: Promise<void> | undefined;
export const stop = () =>
  (stopping ??= (async () => {
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        say(`cleanup: ${String(error)}`);
      }
    }
  })());
export const isStopping = () => stopping !== undefined;

export async function until<A>(what: string, seconds: number, read: () => Promise<A | undefined>) {
  const deadline = Date.now() + seconds * 1_000;
  for (;;) {
    const value = await read().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Gave up after ${seconds} s: ${what}`);
    await NodeTimersPromises.setTimeout(200);
  }
}

export const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => resolve(port));
    });
  });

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

/** A new temporary home, removed by `stop` unless `keep` is set. */
export function createComputer(prefix: string, keep = false) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  const running = new Set<NodeChildProcess.ChildProcess>();
  cleanups.push(() => {
    for (const child of running) child.kill("SIGKILL");
    if (keep) say(`kept ${home}`);
    else NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const data = NodePath.join(home, "data");
  const base = NodePath.join(data, "base");
  const serverLog = NodePath.join(home, "server.log");

  /** Only node and git: the server must not find this computer's real agents or their sign-ins. */
  const bin = NodePath.join(home, "bin");
  NodeFS.mkdirSync(bin);
  NodeFS.symlinkSync(process.execPath, NodePath.join(bin, "node"));
  const env: Record<string, string> = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: NodePath.join(home, "home"),
    TMPDIR: NodePath.join(home, "tmp"),
    MESHROUTER_TELEMETRY_ENABLED: "false",
    MESHROUTER_NO_BROWSER: "1",
    MESHROUTER_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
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
  const node = async (args: ReadonlyArray<string>, cwd = serverDir) => {
    const run = execFile(process.execPath, [...args], { cwd, env, maxBuffer: 64 * 1024 * 1024 });
    running.add(run.child);
    try {
      return await run;
    } finally {
      running.delete(run.child);
    }
  };
  const meshrouter = (...args: string[]) => node(["src/bin.ts", ...args, "--base-dir", base]);

  /** Writes the made-up chats. */
  const seed = (chats: number, projects: number, longTurns: number) =>
    node(
      [
        NodePath.join(import.meta.dirname, "seed.ts"),
        data,
        `${chats}`,
        `${projects}`,
        `${longTurns}`,
      ],
      app,
    );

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
    const log = NodeFS.openSync(serverLog, "w");
    const child = NodeChildProcess.spawn(
      process.execPath,
      ["src/bin.ts", "serve", "--base-dir", base, "--port", `${port}`, "--host", "127.0.0.1"],
      { cwd: serverDir, env, stdio: ["ignore", log, log] },
    );
    NodeFS.closeSync(log);
    const ended = () => child.exitCode !== null || child.signalCode !== null;
    cleanups.push(async () => {
      const agents = descendants(child.pid!);
      if (!ended()) {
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
    const answered = await until("the server to answer", 240, async () => {
      if (ended()) return false;
      const response = await fetch(`http://127.0.0.1:${port}${OLD_WELL_KNOWN}environment`);
      return response.ok ? true : undefined;
    });
    if (!answered) throw new Error("the server stopped");
    return { port, pid: child.pid!, child };
  }

  return { home, data, base, env, serverLog, node, meshrouter, seed, writeSettings, startServer };
}
