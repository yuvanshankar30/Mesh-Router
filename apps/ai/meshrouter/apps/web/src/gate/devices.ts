// The devices signed in through the gate. Only a website session may list or remove them.
const REQUEST_TIMEOUT_MS = 10_000;

export interface Device {
  /** The gate's stored hash, which signs nobody in. */
  readonly id: string;
  /** Empty for a web browser or an app from before devices had names. */
  readonly name?: string | null;
  readonly createdAt: string | number;
  readonly seenAt: string | number;
  readonly current: boolean;
  readonly watch: boolean;
}

export type DeviceList =
  | { readonly state: "ok"; readonly devices: readonly Device[] }
  | { readonly state: "websiteOnly" }
  | { readonly state: "unreachable" };

/**
 * In the Mac app, asks it to take the person to the website, or to say that one is needed.
 * Undefined anywhere else.
 */
export function macConnectDevice(): (() => void) | undefined {
  const app =
    typeof window === "undefined"
      ? undefined
      : window.webkit?.messageHandlers?.meshrouterConnectDevice;
  if (!app) return undefined;
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WebKit's own handler, not a window
  return () => app.postMessage(null);
}

export async function readDevices(): Promise<DeviceList> {
  try {
    const response = await globalThis.fetch("/gate/devices", {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body: unknown = await response.json();
    if (response.ok && Array.isArray(body)) return { state: "ok", devices: body as Device[] };
    // A connected app's own session, as in the Mac app.
    if (response.status === 403 && (body as { error?: unknown } | null)?.error === "website_only")
      return { state: "websiteOnly" };
  } catch {
    // No answer, or one that is not the gate's.
  }
  return { state: "unreachable" };
}

/** False when the gate did not say the device is removed. */
export async function removeDevice(id: string): Promise<boolean> {
  try {
    const response = await globalThis.fetch("/gate/devices/remove", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}
