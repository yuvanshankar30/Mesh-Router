// Checks a hosted copy's settings and makes wrangler.jsonc from them.
//   node scripts/settings.mjs              check, then write wrangler.jsonc
//   node scripts/settings.mjs check        only check
//   node scripts/settings.mjs unchanged    also fail if wrangler.jsonc is not what they make
//   node scripts/settings.mjs get origin   print one checked value
// The file is apps/ai/settings.json, or the one MESHROUTER_SETTINGS names.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bindingName, checkSettings } from "../src/settings.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = path.join(root, "wrangler.jsonc");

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

export function wranglerConfig(settings) {
  return {
    $schema: "./node_modules/wrangler/config-schema.json",
    name: settings.workerName,
    main: "src/index.ts",
    compatibility_date: "2026-12-01",
    // Relayed WebSocket binary frames stay ArrayBuffers.
    compatibility_flags: ["no_websocket_standard_binary_type"],
    // Old settings must not go live, for example with someone who was taken off the list.
    build: { command: "node scripts/settings.mjs unchanged" },
    routes: [{ pattern: new URL(settings.origin).hostname, custom_domain: true }],
    workers_dev: false,
    preview_urls: false,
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
    observability: { enabled: true, logs: { invocation_logs: false } },
    // Nothing in the settings is a secret. The Worker checks them again.
    vars: { GATE_SETTINGS: settings },
    // Private links (no public host name) to T3 on each computer, through its own tunnel. A
    // computer without its token secret (T3_TOKEN_<ID>, never in this file) is offline.
    vpc_services: settings.computers.map(({ id, vpcServiceId }) => ({
      binding: `COMPUTER_${bindingName(id)}`,
      service_id: vpcServiceId,
    })),
  };
}

const wranglerFile = (settings) =>
  `// Made by scripts/settings.mjs. Do not edit: change the settings and run it again.\n${JSON.stringify(wranglerConfig(settings), null, 2)}\n`;

function main([command, name]) {
  const settings = loadSettings();
  if (command === "check") return "The settings are complete.";
  if (command === "get") {
    if (typeof settings[name] !== "string") throw new Error(`The settings have no ${name}.`);
    return settings[name];
  }
  if (command === "unchanged") {
    let now = "";
    try {
      now = readFileSync(output, "utf8");
    } catch {
      // Not made yet.
    }
    if (now === wranglerFile(settings)) return "wrangler.jsonc matches the settings.";
    throw new Error("The settings have changed. Run: node scripts/settings.mjs");
  }
  if (command !== undefined) throw new Error(`Unknown command: ${command}`);
  writeFileSync(output, wranglerFile(settings));
  const secrets = settings.computers.map(({ id }) => `T3_TOKEN_${bindingName(id)}`);
  return `wrangler.jsonc is ready for ${settings.origin}. Its secrets: ${secrets.join(", ")}`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
