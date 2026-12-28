import type { Monitoring } from "./settings.ts";

export const MONITOR_INTERVAL_MS = 5 * 60_000;

type Transition = { down: boolean; since: number };

export interface MonitorState extends Transition {
  missedAt: number | null;
  reportedDown: boolean;
  pending?: Transition[];
  attempts?: number;
  retryAt?: number;
}

type Delivery = (message: string) => Promise<boolean>;

export function observeMonitor(
  previous: MonitorState | undefined,
  reachable: boolean,
  now: number,
): MonitorState {
  const state = previous ?? { down: false, missedAt: null, since: now, reportedDown: false };
  if (reachable === !state.down) {
    if (reachable) return state.missedAt === null ? state : { ...state, missedAt: null };
    return state;
  }
  if (!reachable && state.missedAt === null) return { ...state, missedAt: now };
  const change = { down: !reachable, since: reachable ? now : (state.missedAt ?? now) };
  const first = pendingTransitions(state)[0];
  // Keep the oldest unsent transition and the latest state. An unavailable
  // receiver must not accumulate an unlimited backlog of flapping alerts.
  const pending = first ? (first.down === change.down ? [first] : [first, change]) : [change];
  return { ...state, ...change, missedAt: null, pending };
}

function pendingTransitions(state: MonitorState): Transition[] {
  // Read state written before pending transitions were persisted.
  return (
    state.pending ??
    (state.down === state.reportedDown ? [] : [{ down: state.down, since: state.since }])
  );
}

export const monitorDue = (state: MonitorState, now: number) =>
  pendingTransitions(state).length > 0 && now >= (state.retryAt ?? 0);

export async function flushMonitor(
  state: MonitorState,
  now: number,
  label: string,
  save: (state: MonitorState) => Promise<void>,
  deliver: Delivery,
): Promise<MonitorState> {
  const [next, ...rest] = pendingTransitions(state);
  if (!next || now < (state.retryAt ?? 0)) return state;
  const attempts = Math.min(5, (state.attempts ?? 0) + 1);
  const retry = { ...state, attempts, retryAt: now + MONITOR_INTERVAL_MS * 2 ** (attempts - 1) };
  // Persist the retry deadline before sending so a restart cannot send repeatedly.
  await save(retry);
  const what = next.down ? "can't be reached" : "can be reached again";
  try {
    if (!(await deliver(`${label} ${what} since ${new Date(next.since).toISOString()}.`)))
      return retry;
  } catch {
    return retry;
  }
  const sent = {
    ...retry,
    pending: rest,
    reportedDown: next.down,
    attempts: 0,
    retryAt: now + MONITOR_INTERVAL_MS,
  };
  await save(sent);
  return sent;
}

export async function monitorStep(
  previous: MonitorState | undefined,
  reachable: boolean,
  now: number,
  label: string,
  save: (state: MonitorState) => Promise<void>,
  deliver: Delivery,
) {
  const next = observeMonitor(previous, reachable, now);
  if (previous !== next) await save(next);
  return flushMonitor(next, now, label, save, deliver);
}

export function monitorBatch(
  previous: { slot: number; cursor: number } | undefined,
  scheduledTime: number,
  total: number,
) {
  const slot = Math.floor(scheduledTime / MONITOR_INTERVAL_MS);
  if (!Number.isSafeInteger(slot) || slot <= (previous?.slot ?? -1) || total <= 0) return null;
  const cursor = (previous?.cursor ?? 0) % total;
  const count = Math.min(total, 20);
  return {
    indices: Array.from({ length: count }, (_, index) => (cursor + index) % total),
    next: { slot, cursor: (cursor + count) % total },
  };
}

export async function runScheduledMonitor(
  monitoring: Monitoring | undefined,
  secret: string | undefined,
  scheduledTime: number,
  now: number,
  run: (time: number) => Promise<void>,
) {
  if (!monitoring || !webhookAddress(monitoring.format, secret)) return;
  if (Math.floor(scheduledTime / MONITOR_INTERVAL_MS) !== Math.floor(now / MONITOR_INTERVAL_MS))
    return;
  await run(scheduledTime);
}

/** Only known HTTPS webhook endpoints. Never follow redirects or expose the address in errors. */
export function webhookAddress(
  format: Monitoring["format"],
  secret: string | undefined,
): URL | null {
  if (!secret) return null;
  try {
    const url = new URL(secret);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      url.search
    )
      return null;
    if (
      format === "ntfy" &&
      url.hostname === "ntfy.sh" &&
      /^\/[A-Za-z0-9_-]{1,64}$/.test(url.pathname)
    )
      return url;
    if (
      format === "slack" &&
      url.hostname === "hooks.slack.com" &&
      /^\/services\/[^/]+\/[^/]+\/[^/]+$/.test(url.pathname)
    )
      return url;
    if (
      format === "discord" &&
      url.hostname === "discord.com" &&
      /^\/api\/webhooks\/\d+\/[^/]+$/.test(url.pathname)
    )
      return url;
  } catch {
    // The URL can contain the receiver's credential.
  }
  return null;
}

export async function sendAlert(
  format: Monitoring["format"],
  address: URL,
  message: string,
  request: typeof fetch = fetch,
): Promise<boolean> {
  if (message.includes(address.href)) return false;
  try {
    const body =
      format === "ntfy"
        ? message
        : JSON.stringify(
            format === "slack"
              ? {
                  text: message
                    .replaceAll("&", "&amp;")
                    .replaceAll("<", "&lt;")
                    .replaceAll(">", "&gt;"),
                  mrkdwn: false,
                }
              : { content: message, allowed_mentions: { parse: [] } },
          );
    const response = await request(address, {
      method: "POST",
      headers: {
        "content-type": format === "ntfy" ? "text/plain; charset=utf-8" : "application/json",
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    // A provider's response or a network error can include a secret URL.
    return false;
  }
}

/** Check the actual signed-out page, including the gate's settings, session object and assets. */
export async function siteReachable(
  origin: string,
  request: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await request(new URL("/", origin), {
      headers: { accept: "text/html" },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    if (!response.body) return false;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let page = "";
    try {
      while (page.length < 64 * 1024) {
        const chunk = await reader.read();
        if (chunk.done) return false;
        page += decoder.decode(chunk.value.subarray(0, 64 * 1024 - page.length), { stream: true });
        const config = /<meta\s+name="gate-config"\s+content="([^"]+)"/.exec(page)?.[1];
        if (config !== undefined) return !config.includes("{{CONFIG}}");
      }
      return false;
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch {
    return false;
  }
}

/** A failed site probe only counts when an independent HTTPS endpoint is reachable. */
export async function siteObservation(origin: string, request: typeof fetch = fetch) {
  if (await siteReachable(origin, request)) return true;
  for (const endpoint of [
    "https://connectivitycheck.gstatic.com/generate_204",
    "https://cp.cloudflare.com/generate_204",
  ]) {
    try {
      const response = await request(endpoint, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      await response.body?.cancel().catch(() => {});
      if (response.status === 204) return false;
    } catch {
      // An offline checker cannot establish that the site is down.
    }
  }
  return undefined;
}
