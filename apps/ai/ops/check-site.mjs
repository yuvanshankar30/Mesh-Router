// One check per invocation. Schedule it on one computer, independently of the gate.
import { readFile } from "node:fs/promises";
import { loadSettings } from "../gate/scripts/settings.mjs";
import { checkSite } from "./site-monitor.mts";

async function main([stateFile, secretFile, ...extra]) {
  if (!stateFile || extra.length)
    throw new Error("Usage: node check-site.mjs STATE_FILE [SECRET_FILE]");
  const settings = loadSettings();
  const monitoring = settings.monitoring;
  if (!monitoring) return;
  let secret = process.env[monitoring.webhookSecret]?.trim();
  if (secretFile) {
    try {
      secret = (await readFile(secretFile, "utf8")).trim();
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      secret = undefined;
    }
  }
  await checkSite({ settings, stateFile, secret });
}

try {
  await main(process.argv.slice(2));
} catch {
  // Neither error messages nor stack traces may expose the webhook or a response.
  console.error("Site monitor could not complete. Check its settings, secret and state file.");
  process.exitCode = 1;
}
