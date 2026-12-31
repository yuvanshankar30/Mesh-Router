#!/usr/bin/env node
// Runs the Cloudflare tunnel only while MeshRouter answers on this Mac. It only ever GETs one
// URL of MeshRouter; it never starts, stops or signals it.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, renameSync, statSync } from "node:fs";
import { get } from "node:http";
import path from "node:path";
import { parseEnv } from "node:util";

// cloudflared runs under this shell. Its stdin is a pipe from the watcher: the pipe closes when
// the watcher asks for a stop or dies in any way, so cloudflared cannot be left behind.
const GUARD = `
exec 3<&0
"$@" 3<&- </dev/null &
child=$!
( read -r _ <&3; kill "$child"; sleep 5; kill -9 "$child" ) >/dev/null 2>&1 &
reader=$!
trap 'kill "$child" 2>/dev/null' TERM INT HUP
while kill -0 "$child" 2>/dev/null; do wait "$child"; status=$?; done
kill "$reader" 2>/dev/null
exit "\${status:-0}"
`;

// Beside this file once installed, and one folder up in the repo.
const names = ["old-names.env", "../old-names.env"]
  .map((file) => path.join(import.meta.dirname, file))
  .find(existsSync);
if (!names) throw new Error("old-names.env is missing. Run install again.");
const { OLD_WELL_KNOWN } = parseEnv(readFileSync(names, "utf8"));

const config = {
  port: 3773,
  intervalMs: 5000,
  timeoutMs: 3000,
  maxBackoffMs: 60_000,
  stableMs: 60_000,
  logMaxBytes: 1_000_000,
  ...JSON.parse(readFileSync(process.argv[2], "utf8")),
};
for (const key of ["cloudflared", "tokenFile", "logFile"]) {
  if (!config[key]) throw new Error(`config is missing "${key}"`);
}

function log(message) {
  const line = `${new Date().toISOString()} ${message.replace(/eyJ[\w+/=.-]{20,}/g, "[redacted]")}\n`;
  try {
    if (existsSync(config.logFile) && statSync(config.logFile).size >= config.logMaxBytes) {
      renameSync(config.logFile, `${config.logFile}.1`);
    }
    appendFileSync(config.logFile, line, { mode: 0o600 });
  } catch (error) {
    process.stderr.write(`log failed: ${error.message}\n`);
  }
}

const probe = () =>
  new Promise((resolve) => {
    const request = get(
      {
        host: "127.0.0.1",
        port: config.port,
        path: `${OLD_WELL_KNOWN}environment`,
        agent: false,
        signal: AbortSignal.timeout(config.timeoutMs),
      },
      (response) => {
        response.resume();
        resolve(response.statusCode === 200);
      },
    );
    request.on("error", () => resolve(false));
  });

let child;
let online = false;
let misses = 0;
let failures = 0;
let nextStartAt = 0;
let quitting = false;
let tokenWarned = false;

function start() {
  if (!existsSync(config.tokenFile)) {
    if (!tokenWarned) log(`token file missing: ${config.tokenFile}`);
    tokenWarned = true;
    return;
  }
  tokenWarned = false;
  // TUNNEL_* variables would override the flags, including the token file and the log level.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("TUNNEL_")),
  );
  const command = [
    config.cloudflared,
    ...["tunnel", "--no-autoupdate", "--loglevel", "info"],
    ...["run", "--token-file", config.tokenFile],
  ];
  const startedAt = Date.now();
  const current = spawn("/bin/sh", ["-c", GUARD, "meshrouter-guard", ...command], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child = { process: current, stopping: false };
  const own = child;
  log(`tunnel started (guard pid ${current.pid})`);
  for (const stream of [current.stdout, current.stderr]) {
    let rest = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop().slice(-4000);
      for (const line of lines) log(`cloudflared: ${line.slice(0, 4000)}`);
    });
  }
  current.stdin.on("error", () => {});
  let done = false;
  const ended = (reason) => {
    if (done) return;
    done = true;
    child = undefined;
    if (own.stopping) {
      log("tunnel stopped");
    } else {
      failures = Date.now() - startedAt >= config.stableMs ? 1 : failures + 1;
      const wait = Math.min(config.maxBackoffMs, config.intervalMs * 2 ** (failures - 1));
      nextStartAt = Date.now() + wait;
      log(`tunnel exited (${reason}); retry in ${Math.round(wait / 1000)} s`);
    }
    if (quitting) process.exit(0);
  };
  current.on("error", (error) => ended(error.message));
  current.on("exit", (code, signal) => ended(signal ?? `code ${code}`));
}

function stop() {
  if (!child || child.stopping) return;
  child.stopping = true;
  child.process.stdin.end();
}

async function tick() {
  const answered = await probe();
  if (quitting) return;
  misses = answered ? 0 : misses + 1;
  if (answered && !online) {
    online = true;
    log(`MeshRouter is running on port ${config.port}`);
  } else if (online && misses >= 2) {
    online = false;
    failures = 0;
    nextStartAt = 0;
    log("MeshRouter stopped");
  }
  if (!online) stop();
  else if (answered && !child && Date.now() >= nextStartAt) start();
  setTimeout(tick, config.intervalMs);
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    if (quitting) return;
    quitting = true;
    log(`watcher stopping (${signal})`);
    if (!child) process.exit(0);
    stop();
    setTimeout(() => process.exit(1), 10_000);
  });
}

log("watcher started");
tick();
