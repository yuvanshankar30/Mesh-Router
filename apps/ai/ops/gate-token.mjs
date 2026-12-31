// The token that lets the gate reach this computer. It runs out, and then the site shows this
// computer as offline. mac/meshrouter.sh and windows/meshrouter.ps1 run this. Prints no token.
//   node gate-token.mjs check  SERVER HOME        says how long the token still works
//   node gate-token.mjs remind SERVER HOME        opens a message in its last week (runs daily)
//   node gate-token.mjs renew  SERVER HOME ID     gives the gate a new token
// SERVER is the installed dist/bin.mjs. ID is the computer's name at the gate, such as mac or pc.
// An older token is ended only after the gate has connected with a newer one. renew waits for
// that, and check and remind finish the job if it happens later.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

const LABEL = "gate";
const LIFETIME_DAYS = 90;
const WARN_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
// Becomes part of a secret's name, so nothing but lower-case letters, digits and dashes.
const COMPUTER_ID = /^[a-z][a-z0-9-]{0,30}$/;
const WAIT_SECONDS = Number(process.env.MESHROUTER_GATE_WAIT_SECONDS ?? 120);

const namesFile = path.join(import.meta.dirname, "old-names.env");
if (!existsSync(namesFile)) {
  console.error(`${namesFile} is missing. Run install again.`);
  process.exit(1);
}
const { OLD_ENV, OLD_TOKEN_SECRET } = parseEnv(readFileSync(namesFile, "utf8"));

const [action, server, home, computer] = process.argv.slice(2);
if (!["check", "remind", "renew"].includes(action) || !home) {
  console.error("usage: gate-token.mjs check|remind|renew SERVER HOME [ID]");
  process.exit(2);
}
// A token that has run out is no longer listed, so its end is kept here (a date, not a secret).
const endFile = path.join(home, "gate-token-ends");
const day = (time) => new Date(time).toISOString().slice(0, 10);

function session(action, ...args) {
  // Both command errors and JSON parse errors can quote the server's private output.
  try {
    const output = execFileSync(process.execPath, [server, "auth", "session", action, ...args], {
      encoding: "utf8",
      // Under both names: the installed server can be an older one.
      env: { ...process.env, MESHROUTER_HOME: home, [`${OLD_ENV}HOME`]: home },
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (args.includes("--json")) return JSON.parse(output);
  } catch {
    throw new Error(`The server's session ${action} command failed. Check the server and try again.`);
  }
}

const gateSessions = () =>
  session("list", "--json").filter(
    ({ client }) => client.label === LABEL || client.label?.startsWith(`${LABEL}:`),
  );

/**
 * Ends the tokens issued before the newest one the gate has connected with, among tokens for the
 * same computer name and gate, which the label holds. A plain "gate" label says neither.
 */
function endOlderTokens() {
  const sessions = gateSessions().filter(({ client }) => client.label !== LABEL);
  for (const label of new Set(sessions.map(({ client }) => client.label))) {
    const same = sessions.filter(({ client }) => client.label === label);
    const used = same
      .filter(({ lastConnectedAt }) => lastConnectedAt)
      .map(({ issuedAt }) => Date.parse(issuedAt));
    if (used.length === 0) continue;
    const newest = Math.max(...used);
    for (const { sessionId, issuedAt } of same) {
      if (Date.parse(issuedAt) < newest) session("revoke", sessionId);
    }
  }
}

/** When the newest gate token ends, in ms, or null if none is known here. */
function tokenEnd() {
  const ends = gateSessions().map(({ expiresAt }) => Date.parse(expiresAt));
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

function gateConfig(gate) {
  const file = path.join(gate, "wrangler.jsonc");
  if (!existsSync(file)) {
    throw new Error(
      "apps/ai/gate/wrangler.jsonc is missing, so nothing was changed. Run `pnpm settings` in " +
        "apps/ai/gate, which makes it from apps/ai/settings.json, then run renew again.",
    );
  }
  return readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * The settings can give a computer's secret another name. Otherwise a gate that has the token under the
 * old name keeps it there, or there would be two and an older gate would not see the new one.
 */
function secretName(gate, saved) {
  let own;
  try {
    const { computers } = JSON.parse(gateConfig(gate)).vars.GATE_SETTINGS;
    own = computers.find(({ id }) => id === computer)?.tokenSecret;
  } catch {
    // A file made by hand has no settings in it.
  }
  if (own) return own;
  const id = computer.toUpperCase().replaceAll("-", "_");
  const [name, oldName] = [`MESH_TOKEN_${id}`, `${OLD_TOKEN_SECRET}${id}`];
  return saved.includes(`"${oldName}"`) && !saved.includes(`"${name}"`) ? oldName : name;
}

/** The public repo ships placeholders, and a token saved with those would reach no gate. */
const hasExampleValues = (gate) => /YOUR_|\bexample\.com\b/.test(gateConfig(gate));

/** The Worker's name, which is the first "name" in its settings. */
const gateName = (gate) => /"name"\s*:\s*"([^"]+)"/.exec(gateConfig(gate))?.[1] ?? "unnamed";

/** True once the gate has connected with this session, which shows it holds the new token. */
async function gateUses(sessionId) {
  const end = Date.now() + WAIT_SECONDS * 1000;
  for (;;) {
    if (gateSessions().some((item) => item.sessionId === sessionId && item.lastConnectedAt)) {
      return true;
    }
    if (Date.now() >= end) return false;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

async function renew() {
  if (!COMPUTER_ID.test(computer ?? "")) {
    throw new Error("Give the computer's name at the gate: lower-case letters, digits and dashes.");
  }
  const gate = path.join(import.meta.dirname, "..", "gate");
  if (hasExampleValues(gate)) {
    throw new Error(
      "apps/ai/gate/wrangler.jsonc still holds example values (YOUR_..., example.com), so nothing " +
        "was changed. Put your own values in apps/ai/settings.json, run `pnpm settings` in apps/ai/gate, " +
        "then run renew again.",
    );
  }
  // Asked for a Worker that does not exist, "secret put" makes an empty one and reports success.
  const found = wrangler(gate, ["secret", "list"]);
  if (found.status !== 0) {
    // It lists only names, never a value, so its own words are safe to show.
    const said = [found.stdout, found.stderr, found.error?.message].filter(Boolean).join("\n").trim();
    console.error(
      `${said}\n\nCould not read the gate's Worker, so nothing was changed. If Cloudflare asks you to sign in, run\n` +
        "`npx wrangler login` in apps/ai/gate. Also check the Worker's name in wrangler.jsonc there.",
    );
    process.exit(1);
  }
  const secret = secretName(gate, found.stdout);
  const label = `${LABEL}:${computer}@${gateName(gate)}`;
  const issued = session("issue", "--label", label, "--ttl", `${LIFETIME_DAYS}d`, "--json");
  if (typeof issued?.token !== "string" || !issued.token.trim()) {
    throw new Error("The server did not return a token. Nothing was sent to the gate.");
  }
  console.log(`Saving the new token as the gate's secret ${secret}...`);
  // Through stdin, so the token is never in a process list.
  const saved = wrangler(gate, ["secret", "put", secret], issued.token);
  if (saved.status !== 0) {
    // Don't echo the uploader's output. It can include part of the secret.
    // The answer can be lost after the secret was saved, so ending this token could cut the gate off.
    console.error(
      "\nCould not tell whether the gate took the new token, so no token was ended.\n" +
        "If Cloudflare asks you to sign in, run `npx wrangler login`. Then run renew again.",
    );
    process.exit(1);
  }
  writeFileSync(endFile, `${issued.expiresAt}\n`);
  console.log(`Saved. The new token works until ${day(issued.expiresAt)}.`);
  console.log("Open this computer on the site now, so the gate connects with the new token...");
  if (await gateUses(issued.sessionId)) {
    endOlderTokens();
    console.log("Done. The gate uses the new token, and the older ones were ended.");
  } else {
    console.log(
      "The gate has not connected yet, so the older token was kept. The next status, or the daily\n" +
        "check, ends it once the gate has used the new one.",
    );
  }
}

try {
  if (action === "renew") {
    await renew();
  } else {
    endOlderTokens();
    if (action === "check") {
      console.log(`gate token: ${describe(tokenEnd())}`);
    } else {
      const end = tokenEnd();
      if (end !== null && end - Date.now() < WARN_DAYS * DAY) {
        showMessage(`This computer's token for the MeshRouter site: ${describe(end)}.`);
      }
    }
  }
} catch (error) {
  // Only the message: the error object also holds the output of the command that failed.
  console.error(error.message);
  process.exit(1);
}
