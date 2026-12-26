// oxlint-disable effecttsgo/node-builtin-import -- Build configs read this before an Effect runtime exists.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export interface HostingSettings {
  /** Where this copy is hosted, such as `https://ai.example.org`. */
  readonly origin: string;
  /** The iPhone app's bundle id and the Android package. */
  readonly appBundleId: string | undefined;
}

const DEFAULT_FILE = NodePath.resolve(
  NodeURL.fileURLToPath(import.meta.url),
  "../../../../settings.json",
);

/**
 * The two hosting settings an app build needs, or null without a settings file: an app for one
 * computer has none. The file is `settings.json` beside this folder (see `settings.example.json`),
 * or the one MESHROUTER_SETTINGS names. The gate's own check covers the rest of it; this folder is
 * also copied to computers without the gate, so it cannot use that one.
 */
export function loadHostingSettings(
  chosen: string | undefined = process.env.MESHROUTER_SETTINGS || undefined,
): HostingSettings | null {
  const file = chosen ?? DEFAULT_FILE;
  if (chosen === undefined && !NodeFS.existsSync(file)) return null;
  let value: { readonly origin?: unknown; readonly appBundleId?: unknown } | null;
  try {
    value = JSON.parse(NodeFS.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`Could not read the hosting settings in ${file}.`);
  }
  const origin = value?.origin;
  if (typeof origin !== "string" || !isSiteOrigin(origin)) {
    throw new Error(`"origin" in ${file} must be https:// and your own host name, nothing more.`);
  }
  const appBundleId = value?.appBundleId;
  if (
    appBundleId !== undefined &&
    (typeof appBundleId !== "string" ||
      !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(appBundleId) ||
      appBundleId.startsWith("com.example."))
  ) {
    throw new Error(`"appBundleId" in ${file} must look like com.your-name.meshrouter.`);
  }
  return { origin, appBundleId };
}

function isSiteOrigin(text: string): boolean {
  const url = URL.canParse(text) ? new URL(text) : null;
  return url?.protocol === "https:" && url.origin === text && !/[./]example\.com$/.test(text);
}
