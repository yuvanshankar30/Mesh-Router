// Only for install.yml. This installs real services and moves their data folder.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
} from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { parseEnv } from "node:util";
import {
  LONG_THREAD_ID,
  projectIdOf,
} from "../../apps/ai/meshrouter/scripts/metrics/gate/fixture.ts";

const windows = process.platform === "win32";
const linux = process.platform === "linux";
const root = windows
  ? "C:\\meshrouter"
  : linux
    ? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "meshrouter/runner")
    : join(homedir(), "Library/Application Support/MeshRouter/runner");
const home = join(root, "data");
const { OLD_WELL_KNOWN } = parseEnv(
  readFileSync(new URL("../../apps/ai/ops/old-names.env", import.meta.url), "utf8"),
);
const node = join(root, windows ? "node/node.exe" : "MeshRouter");
const server = () =>
  windows
    ? readFileSync(join(root, "bin/server-path.txt"), "utf8").trim()
    : join(root, "app/dist/bin.mjs");
const port = windows ? 47820 : 47821;
const domain = `gui/${process.getuid?.()}`;
const label = "com.example.meshrouter.server";
const unit = "meshrouter-server.service";
const units = join(homedir(), ".config/systemd/user");
const clone = join(homedir(), "Mesh-Router");
const remote = join(homedir(), "origin.git");
const app = "apps/ai/meshrouter";

// The server writes a one-time pairing link and code to stdout. Never upload them.
function log(text) {
  const clean = text
    .replaceAll(homedir(), "~")
    .replace(/^.*pairingUrl.*$/gim, "[pairing link hidden]")
    .replace(/^.*(Pairing URL|Token):.*$/gm, "[pairing link hidden]")
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1 [link hidden]");
  console.log(clean);
  appendFileSync("install.log", clean + "\n");
}

function run(program, args, quiet = false) {
  const result = spawnSync(program, args, {
    // A closed pipe skips the optional tunnel prompt on both systems.
    encoding: "utf8",
    input: "",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (!quiet && result.stdout) log(result.stdout.trimEnd());
  if (result.stderr) log(result.stderr.trimEnd());
  assert.equal(result.status, 0, `${program} ${args.join(" ")} exited ${result.status}`);
  return result.stdout.trim();
}

const git = (...args) => run("git", args);
const powershell = (...args) =>
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args]);
const cli = (...args) => run(node, [server(), ...args], args[0] === "thread");
const script = join(
  clone,
  "apps/ai/ops",
  windows ? "windows/meshrouter.ps1" : linux ? "linux/meshrouter.sh" : "mac/meshrouter.sh",
);
const installer = (action) =>
  windows ? powershell("-File", script, action) : run(script, [action]);

// link prints a live code, so none of its output is logged.
function checkLink() {
  const address = "https://vm.example.com";
  const [program, args] = windows
    ? [
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          script,
          "link",
          "-Address",
          address,
        ],
      ]
    : [script, ["link", "--address", address]];
  const result = spawnSync(program, args, { encoding: "utf8", input: "" });
  if (result.error) throw result.error;
  if (result.status !== 0 && result.stderr) log(result.stderr.trimEnd());
  assert(result.status === 0, `link exited ${result.status}`);
  assert(
    result.stdout.includes(`Pairing URL: ${address}/pair#token=`),
    "link printed no link for the given address",
  );
  log("link printed a link for the given address. It is not shown here.");
}

async function waitForService(up) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const response = await fetch(`http://127.0.0.1:${port}${OLD_WELL_KNOWN}environment`, {
      signal: AbortSignal.timeout(3000),
    }).catch((error) => {
      if (error.cause?.code === "ECONNREFUSED") return null;
      if (
        error.name === "TimeoutError" ||
        ["ECONNRESET", "UND_ERR_SOCKET"].includes(error.cause?.code)
      ) {
        return undefined;
      }
      throw error;
    });
    if (up ? response?.ok : response === null) {
      log(`Server ${up ? "answers" : "stopped"} on port ${port}.`);
      return;
    }
    await sleep(500);
  }
  throw new Error(`Server did not ${up ? "start" : "stop"} in 120 seconds.`);
}

// Move the whole home only after the service stops. On Windows the supervisor can leave
// its child behind. Remember the listener's PID before stopping the scheduled task.
async function moveHome(suffix) {
  if (windows) {
    powershell(
      "-Command",
      String.raw`
      $ErrorActionPreference = 'Stop'
      $listener = Get-NetTCPConnection -LocalPort 47820 -State Listen
      $child = Get-Process -Id $listener.OwningProcess
      if ($child.Path -ne 'C:\meshrouter\node\node.exe') { throw 'Unexpected server' }
      Disable-ScheduledTask 'MeshRouter Server'
      Stop-ScheduledTask 'MeshRouter Server'
      if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
    `,
    );
  } else if (linux) {
    run("systemctl", ["--user", "stop", unit]);
  } else {
    run("launchctl", ["bootout", `${domain}/${label}`]);
  }
  await waitForService(false);
  renameSync(home, home + suffix);
}

async function startService() {
  if (windows) {
    powershell(
      "-Command",
      `
      $ErrorActionPreference = 'Stop'
      Enable-ScheduledTask 'MeshRouter Server'
      Start-ScheduledTask 'MeshRouter Server'
    `,
    );
  } else if (linux) {
    run("systemctl", ["--user", "start", unit]);
  } else {
    run("launchctl", [
      "bootstrap",
      domain,
      join(homedir(), "Library/LaunchAgents", label + ".plist"),
    ]);
  }
  await waitForService(true);
}

// Use the same read-only check on the original seed and after uninstall, when the CLI is gone.
export function storedChat(base) {
  const db = new DatabaseSync(join(base, "userdata/statev2.sqlite"), { readOnly: true });
  try {
    const thread = db
      .prepare(
        `
      SELECT t.thread_id, t.title, p.project_id
      FROM orchestration_v2_projection_threads t JOIN projection_projects p USING (project_id)
      WHERE t.thread_id = ? AND t.deleted_at IS NULL AND p.deleted_at IS NULL
    `,
      )
      .get(LONG_THREAD_ID);
    assert.equal(thread?.project_id, projectIdOf(0), "Missing seeded project or chat");
    // The seed gives each question and answer the same timestamp. Put the user first.
    const messages = db
      .prepare(
        `
      SELECT role, json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages WHERE thread_id = ?
      ORDER BY created_at, role DESC
    `,
      )
      .all(LONG_THREAD_ID)
      .map(({ role, text }) => ({ role, text }));
    assert.deepEqual(
      messages.map((m) => m.role),
      ["user", "assistant", "user", "assistant"],
    );
    assert(messages.every((m) => m.text.length > 0));
    return { title: thread.title, messages };
  } finally {
    db.close();
  }
}

function checkChat(expected) {
  const { thread, messages } = JSON.parse(
    cli("thread", "show", LONG_THREAD_ID, "--json", "--base-dir", home),
  );
  assert.equal(thread.projectId, projectIdOf(0));
  assert.equal(thread.threadId, LONG_THREAD_ID);
  assert.deepEqual(
    { title: thread.title, messages: messages.map(({ role, text }) => ({ role, text })) },
    expected,
  );
  log("The running server returned the project, chat and all four messages.");
}

function checkVersion(version) {
  const status = installer("status");
  assert.equal(/^version:\s+(.+)$/m.exec(status)?.[1], version);
  assert(status.includes(`answers on port ${port}`));
  if (windows) {
    assert.match(status, /gate token:\s+none found/);
    assert.match(status, /MeshRouter Server\s+Running/);
    assert.doesNotMatch(status, /MeshRouter Tunnel/);
  } else {
    // Linux says when the server would stop at sign-out.
    assert.doesNotMatch(status, /sign out:/);
    assert.match(status, /tunnel:\s+not installed/);
    // Only a website uses the gate token, and only with a tunnel.
    assert.doesNotMatch(status, /gate token/);
  }
}

function backups(folder) {
  return readdirSync(folder).filter((name) => name.startsWith("meshrouter-backup-"));
}

async function main() {
  log("::group::Clone main from a local bare repository and install without a website");
  git("checkout", "-B", "main");
  git("clone", "--bare", ".", remote);
  git("clone", remote, clone);
  const version = () => git("-C", clone, "log", "-1", "--format=%h (%cs)", "--", app);
  const first = version();
  installer("install");
  await waitForService(true);
  checkVersion(first);
  if (linux) {
    // It starts with the computer and outlasts a sign-out.
    assert.equal(run("systemctl", ["--user", "is-enabled", unit]), "enabled");
    const linger = ["show-user", userInfo().username, "-p", "Linger", "--value"];
    assert.equal(run("loginctl", linger), "yes");
  }
  checkLink();

  log("::endgroup::\n::group::Seed one project and one chat, then install again");
  const seed = join(root, "fixture");
  run(process.execPath, [join(clone, app, "scripts/metrics/gate/seed.ts"), seed, "1", "1", "2"]);
  const expected = storedChat(join(seed, "base"));
  await moveHome(".empty");
  renameSync(join(seed, "base"), home);
  await startService();
  checkChat(expected);
  installer("install");
  await waitForService(true);
  checkVersion(first);
  checkChat(expected);

  log("::endgroup::\n::group::Update to a second local commit");
  // The installer uses the last commit touching the app. Change just its README.
  const file = app + "/README.md";
  appendFileSync(file, "\nInstall check, version two.\n");
  git(
    "-c",
    "user.name=Install Test",
    "-c",
    "user.email=install@example.com",
    "commit",
    "-m",
    "Test update",
    "--",
    file,
  );
  git("-C", remote, "fetch", process.cwd(), "HEAD:refs/heads/main");
  installer("update");
  await waitForService(true);
  const second = version();
  assert.notEqual(first, second);
  assert.equal(git("-C", clone, "rev-parse", "HEAD"), git("rev-parse", "HEAD"));
  checkVersion(second);
  checkChat(expected);
  assert.equal(backups(join(home, "backups")).length, 1, "Expected the update backup");

  log("::endgroup::\n::group::Undo and check the previous version");
  installer("undo");
  await waitForService(true);
  checkVersion(first);
  checkChat(expected);
  assert.equal(backups(join(home, "backups")).length, 2, "Expected the undo backup");

  log("::endgroup::\n::group::Back up the running server and verify the backup");
  const out = join(root, "manual");
  cli("backup", "--base-dir", home, "--out", out);
  const saved = backups(out);
  assert.equal(saved.length, 1);
  const backup = join(out, saved[0]);
  cli("restore", backup, "--check");

  log("::endgroup::\n::group::Restore into an empty folder, restart and check status");
  await moveHome(".before-restore");
  mkdirSync(home, { mode: 0o700 });
  cli("restore", backup, "--into", home);
  assert.deepEqual(storedChat(home), expected);
  await startService();
  checkVersion(first);
  checkChat(expected);

  log("::endgroup::\n::group::Uninstall and check the saved chat");
  installer("uninstall");
  await waitForService(false);
  assert(!existsSync(node) && !existsSync(join(root, "app")), "Program still installed");
  if (windows) {
    powershell(
      "-Command",
      "if (Get-ScheduledTask 'MeshRouter *' -ErrorAction SilentlyContinue) { throw 'Task still registered' }; exit 0",
    );
  } else if (linux) {
    assert(!existsSync(join(units, unit)), unit + " still installed");
  } else {
    for (const service of [label, "com.example.meshrouter.token"]) {
      assert(
        !existsSync(join(homedir(), "Library/LaunchAgents", service + ".plist")),
        service + " still installed",
      );
    }
  }
  assert.deepEqual(storedChat(home), expected);
  log("Uninstall kept the project, chat and all four messages.\n::endgroup::");
}

if (import.meta.main) {
  assert(
    process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_KIND === "github-hosted",
    "Only run this on a fresh GitHub-hosted runner",
  );
  assert(!existsSync(root) && !existsSync(clone), "Expected a clean runner");
  try {
    await main();
  } catch (error) {
    log(`::endgroup::\nFAILED: ${error.stack}`);
    const file = join(root, windows ? "logs/server.log.err" : "server.log");
    if (existsSync(file)) log(readFileSync(file, "utf8").split("\n").slice(-200).join("\n"));
    process.exitCode = 1;
  }
}
