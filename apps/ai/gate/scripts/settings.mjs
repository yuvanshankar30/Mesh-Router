// Checks a hosted copy's settings and makes wrangler.jsonc from them.
//   node scripts/settings.mjs              check, then write wrangler.jsonc
//   node scripts/settings.mjs check        only check
//   node scripts/settings.mjs unchanged    also fail if wrangler.jsonc is not what they make
//   node scripts/settings.mjs get origin   print one checked value
// Generate, check and unchanged use fixed live/test files. App builds may use MESHROUTER_SETTINGS with get.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bindingName, checkSettings, tokenNames, voiceName } from "../src/settings.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const liveFile = path.resolve(root, "../settings.json");
const testFile = path.resolve(root, "../settings.test.json");

export function loadSettings(
  file = process.env.MESHROUTER_SETTINGS || path.resolve(root, "../settings.json"),
) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(
      `No settings at ${file}. Copy apps/ai/settings.example.json there and fill it in.`,
    );
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    // Not the parser's own message: it can quote the file.
    throw new Error(`${file} is not valid JSON. Look for a missing quote or an extra comma.`);
  }
  const checked = checkSettings(value);
  if ("problems" in checked)
    throw new Error([`Fix ${file} first:`, ...checked.problems.map((p) => `  - ${p}`)].join("\n"));
  return checked.settings;
}

export function checkIsolation(live, test) {
  const problems = [];
  const shared = (where, values, other) => {
    if (values.some((value) => other.includes(value)))
      problems.push(`Test ${where} overlaps live settings.`);
  };
  shared(
    "address",
    [test.origin, test.firebase.authDomain],
    [live.origin, live.firebase.authDomain],
  );
  if (
    new URL(test.origin).hostname === live.firebase.authDomain ||
    new URL(live.origin).hostname === test.firebase.authDomain
  )
    problems.push("Test and live addresses overlap.");
  shared("Worker name", [test.workerName], [live.workerName]);
  shared("Firebase project", [test.firebase.projectId], [live.firebase.projectId]);
  shared("Firebase API key", [test.firebase.apiKey], [live.firebase.apiKey]);
  if (test.firebase.appId && test.firebase.appId === live.firebase.appId)
    problems.push("Test Firebase app id overlaps live settings.");
  shared(
    "computer link",
    test.computers.map((c) => c.vpcServiceId.toLowerCase()),
    live.computers.map((c) => c.vpcServiceId.toLowerCase()),
  );
  shared(
    "secret name",
    [
      ...test.computers.flatMap(tokenNames),
      voiceName(test),
      ...(test.monitoring ? [test.monitoring.webhookSecret] : []),
    ],
    [
      ...live.computers.flatMap(tokenNames),
      voiceName(live),
      ...(live.monitoring ? [live.monitoring.webhookSecret] : []),
    ],
  );
  if (test.appBundleId && test.appBundleId === live.appBundleId)
    problems.push("Test appBundleId overlaps live settings.");
  if (problems.length) throw new Error(problems.join("\n"));
}

export function deploymentSettings(environment) {
  if (environment !== "live" && environment !== "test") throw new Error("Choose live or test.");
  const file = environment === "test" ? testFile : liveFile;
  const settings = loadSettings(file);
  if (environment === "test") checkIsolation(loadSettings(liveFile), settings);
  else if (existsSync(testFile)) checkIsolation(settings, loadSettings(testFile));
  return { file, settings };
}

export function wranglerConfig(settings, environment = "live") {
  return {
    $schema: "./node_modules/wrangler/config-schema.json",
    name: settings.workerName,
    main: "src/index.ts",
    compatibility_date: "2026-12-01",
    // Relayed WebSocket binary frames stay ArrayBuffers.
    compatibility_flags: ["no_websocket_standard_binary_type"],
    // Old settings must not go live, for example with someone who was taken off the list.
    build: { command: `node scripts/settings.mjs unchanged ${environment}` },
    routes: [{ pattern: new URL(settings.origin).hostname, custom_domain: true }],
    workers_dev: false,
    preview_urls: false,
    // Send an empty list to remove any schedule from a previous release.
    triggers: { crons: settings.monitoring ? ["*/5 * * * *"] : [] },
    assets: {
      directory: "./assets-dist",
      binding: "ASSETS",
      // The Worker sees every request; no file is served without its check.
      run_worker_first: true,
      html_handling: "none",
      not_found_handling: "none",
    },
    durable_objects: { bindings: [{ name: "GATE", class_name: "Gate" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["Gate"] }],
    // Invocation logs would record request headers.
    observability: { enabled: true, logs: { invocation_logs: false }, traces: { enabled: false } },
    // Nothing in the settings is a secret. The Worker checks them again.
    vars: { GATE_SETTINGS: settings },
    // Private links (no public host name) to MeshRouter on each computer, through its own tunnel. A
    // computer without its token secret (MESH_TOKEN_<ID>, never in this file) is offline.
    vpc_services: settings.computers.map(({ id, vpcServiceId }) => ({
      binding: `COMPUTER_${bindingName(id)}`,
      service_id: vpcServiceId,
    })),
  };
}

export const wranglerFile = (settings, environment) =>
  `// Made by scripts/settings.mjs. Do not edit: change the settings and run it again.\n${JSON.stringify(wranglerConfig(settings, environment), null, 2)}\n`;

function main([command, name]) {
  if (command === "get") {
    const settings = loadSettings();
    if (
      name === "origin" &&
      process.env.MESHROUTER_GATE_URL &&
      process.env.MESHROUTER_GATE_URL !== settings.origin
    )
      throw new Error("MESHROUTER_GATE_URL differs from the selected hosting settings.");
    if (name === "voiceSecret") return voiceName(settings);
    if (typeof settings[name] !== "string") throw new Error(`The settings have no ${name}.`);
    return settings[name];
  }
  const environment = name ?? "live";
  const { settings } = deploymentSettings(environment);
  const output = path.join(root, environment === "test" ? "wrangler.test.jsonc" : "wrangler.jsonc");
  if (command === "check") return "The settings are complete.";
  if (command === "unchanged") {
    let now = "";
    try {
      now = readFileSync(output, "utf8");
    } catch {
      // Not made yet.
    }
    if (now === wranglerFile(settings, environment))
      return `${path.basename(output)} matches the settings.`;
    throw new Error(
      `The settings have changed. Run: node scripts/settings.mjs generate ${environment}`,
    );
  }
  if (command !== undefined && command !== "generate")
    throw new Error(`Unknown command: ${command}`);
  writeFileSync(output, wranglerFile(settings, environment), { mode: 0o600 });
  const secrets = settings.computers.map((computer) => tokenNames(computer)[0]);
  return `Wrangler config is ready. Its computer secrets: ${secrets.join(", ")}`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
