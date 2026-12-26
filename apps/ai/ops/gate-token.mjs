// The token that lets the gate reach this computer. It runs out, and then the site shows this
// computer as offline. mac/meshrouter.sh and windows/meshrouter.ps1 run this. Prints no token.
//   node gate-token.mjs check  SERVER T3HOME        says how long the token still works
//   node gate-token.mjs remind SERVER T3HOME        opens a message in its last week (runs daily)
//   node gate-token.mjs renew  SERVER T3HOME mac    gives the gate a new token (or: pc)
// SERVER is the installed dist/bin.mjs.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const LABEL = "gate";
const LIFETIME_DAYS = 90;
const WARN_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const SECRETS = { mac: "T3_TOKEN_MAC", pc: "T3_TOKEN_PC" };

const [action, server, home, computer] = process.argv.slice(2);
if (!["check", "remind", "renew"].includes(action) || !home) {
  console.error("usage: gate-token.mjs check|remind|renew SERVER T3HOME [mac|pc]");
  process.exit(2);
}
// A token that has run out is no longer listed, so its end is kept here (a date, not a secret).
const endFile = path.join(home, "gate-token-ends");
const day = (time) => new Date(time).toISOString().slice(0, 10);

function session(...args) {
  return execFileSync(process.execPath, [server, "auth", "session", ...args], {
    encoding: "utf8",
    env: { ...process.env, T3CODE_HOME: home },
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/** When the newest gate token ends, in ms, or null if none is known here. */
function tokenEnd() {
  const ends = JSON.parse(session("list", "--json"))
    .filter(({ client }) => client.label === LABEL)
    .map(({ expiresAt }) => Date.parse(expiresAt));
  if (ends.length > 0) {
    const end = Math.max(...ends);
    writeFileSync(endFile, `${new Date(end).toISOString()}\n`);
    return end;
  }
  return existsSync(endFile) ? Date.parse(readFileSync(endFile, "utf8").trim()) : null;
}

function describe(end) {
  if (end === null) return "none found. If the site can't reach this computer, run renew";
  const days = Math.floor((end - Date.now()) / DAY);
  if (end <= Date.now()) return `RAN OUT on ${day(end)}. Run renew`;
  if (days < WARN_DAYS) return `RUNS OUT SOON, on ${day(end)} (${days} full days left). Run renew`;
  return `works until ${day(end)} (${days} days left)`;
}

function showMessage(text) {
  if (process.platform === "win32") {
    const popup = "(New-Object -ComObject WScript.Shell).Popup($env:MESSAGE, 0, 'MeshRouter', 48)";
    execFileSync("powershell.exe", ["-NoProfile", "-Command", popup], {
      env: { ...process.env, MESSAGE: text },
      stdio: "ignore",
    });
  } else {
    const alert = 'on run {text}\ndisplay alert "MeshRouter" message text as warning\nend run';
    execFileSync("/usr/bin/osascript", ["-e", alert, text], { stdio: "ignore" });
  }
}

/** The gate folder's own wrangler, or the version it asks for through npx. */
function wrangler(gate, args, input) {
  const own = path.join(gate, "node_modules", "wrangler", "bin", "wrangler.js");
  const { devDependencies } = JSON.parse(readFileSync(path.join(gate, "package.json"), "utf8"));
  const npx = ["--yes", `wrangler@${devDependencies.wrangler.replace("^", "")}`];
  // Windows can't start npx.cmd without a command prompt, so npm's script is run directly.
  const npxScript = path.join(process.execPath, "..", "node_modules", "npm", "bin", "npx-cli.js");
  const [program, ...first] = existsSync(own)
    ? [process.execPath, own]
    : process.platform === "win32"
      ? [process.execPath, npxScript, ...npx]
      : ["npx", ...npx];
  return spawnSync(program, [...first, ...args], { cwd: gate, encoding: "utf8", input });
}

function renew() {
  const secret = SECRETS[computer];
  if (!secret) throw new Error(`Unknown computer: ${computer}`);
  const gate = path.join(import.meta.dirname, "..", "gate");
  // Ctrl-C stops wrangler; this script goes on, so that it can take the unused token back.
  process.on("SIGINT", () => {});
  // Asked for a Worker that does not exist, "secret put" makes an empty one and reports success.
  const found = wrangler(gate, ["secret", "list"]);
  if (found.status !== 0) {
    console.error(`${found.stdout ?? ""}${found.stderr ?? ""}${found.error?.message ?? ""}`.trim());
    console.error(
      "\nThe gate's Worker was not found, so nothing was changed. If Cloudflare asks you to sign in, run\n" +
        "`npx wrangler login` in apps/ai/gate. Also check the Worker's name in wrangler.jsonc there.",
    );
    process.exit(1);
  }
  const issued = JSON.parse(
    session("issue", "--label", LABEL, "--ttl", `${LIFETIME_DAYS}d`, "--json"),
  );
  console.log(`Saving the new token as the gate's secret ${secret}...`);
  // Through stdin, so the token is never in a process list.
  const saved = wrangler(gate, ["secret", "put", secret], issued.token);
  if (saved.status !== 0) {
    const reason = `${saved.stdout ?? ""}${saved.stderr ?? ""}${saved.error?.message ?? ""}`;
    console.error(reason.replaceAll(issued.token, "[hidden]").trim());
    session("revoke", issued.sessionId);
    console.error(
      "\nThe gate did not take the new token, so it was cancelled. The old one is unchanged.\n" +
        "If Cloudflare asks you to sign in, run `npx wrangler login` and then renew again.",
    );
    process.exit(1);
  }
  writeFileSync(endFile, `${issued.expiresAt}\n`);
  console.log(`Done. The new token works until ${day(issued.expiresAt)}. The old one ends by itself.`);
}

try {
  if (action === "check") {
    console.log(`gate token: ${describe(tokenEnd())}`);
  } else if (action === "remind") {
    const end = tokenEnd();
    if (end !== null && end - Date.now() < WARN_DAYS * DAY) {
      showMessage(`This computer's token for the MeshRouter site: ${describe(end)}.`);
    }
  } else {
    renew();
  }
} catch (error) {
  // Only the message: the error object also holds the output of the command that failed.
  console.error(error.message);
  process.exit(1);
}
