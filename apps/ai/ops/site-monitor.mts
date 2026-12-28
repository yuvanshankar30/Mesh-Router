import { mkdir, readdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  MONITOR_INTERVAL_MS,
  monitorStep,
  sendAlert,
  siteObservation,
  webhookAddress,
  type MonitorState,
} from "../gate/src/monitor.ts";
import type { Settings } from "../gate/src/settings.ts";

type Saved = { site: string; state: MonitorState };

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

export async function checkSite({
  settings,
  stateFile,
  secret,
  now = Date.now(),
  request = fetch,
}: {
  settings: Settings;
  stateFile: string;
  secret: string | undefined;
  now?: number;
  request?: typeof fetch;
}) {
  const monitoring = settings.monitoring;
  if (!monitoring || !secret) return;
  const address = webhookAddress(monitoring.format, secret);
  if (!address) throw new Error("The monitor webhook is invalid.");
  const site = `${settings.workerName}:${settings.origin}`;
  const slots = `${stateFile}.checks`;
  const slot = Math.floor(now / MONITOR_INTERVAL_MS);
  await mkdir(slots, { recursive: true, mode: 0o700 });
  // Keep a claim for the entire slot even after a crash. A later slot can proceed.
  try {
    await mkdir(path.join(slots, String(slot)), { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return;
    throw error;
  }
  for (const entry of await readdir(slots)) {
    if (/^\d+$/.test(entry) && Number(entry) < slot - 1) {
      await rmdir(path.join(slots, entry)).catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
    }
  }

  let previous: MonitorState | undefined;
  try {
    const saved = JSON.parse(await readFile(stateFile, "utf8")) as Saved | MonitorState;
    if ("site" in saved && saved.site !== site) throw new Error("State belongs to another site.");
    previous = "site" in saved ? saved.state : saved;
    if (
      typeof previous?.down !== "boolean" ||
      typeof previous.reportedDown !== "boolean" ||
      !Number.isFinite(previous.since) ||
      (previous.missedAt !== null && !Number.isFinite(previous.missedAt))
    ) {
      throw new Error("Invalid monitor state.");
    }
  } catch (error) {
    if (!missing(error)) throw new Error("Could not read monitor state for this site.");
  }

  const save = async (state: MonitorState) => {
    const temporary = `${stateFile}.${slot}.tmp`;
    await writeFile(temporary, JSON.stringify({ site, state }), { mode: 0o600 });
    await rename(temporary, stateFile);
  };
  const reachable = await siteObservation(settings.origin, request);
  if (reachable === undefined) {
    if (previous && previous.missedAt !== null) await save({ ...previous, missedAt: null });
    return;
  }
  await monitorStep(previous, reachable, now, `${settings.workerName}: Site`, save, (message) =>
    sendAlert(monitoring.format, address, message, request),
  );
}
