import type { OLD_TOKEN_SECRET } from "../../meshrouter/packages/contracts/src/legacyNames.ts";
import { type Checked, checkSettings, type Settings } from "./settings.ts";

export const LIMITS = {
  sessionMs: 24 * 60 * 60 * 1000,
  idleMs: 8 * 60 * 60 * 1000,
  /** An iPhone or Mac app that was connected with a code. */
  deviceSessionMs: 30 * 24 * 60 * 60 * 1000,
  deviceIdleMs: 14 * 24 * 60 * 60 * 1000,
  /** How long a removed device is still told that it was removed. */
  removedMs: 30 * 24 * 60 * 60 * 1000,
  /** How stale the stored last-use time may get before it is written again. */
  touchMs: 60 * 1000,
  /** How long the phone app has to swap its one-time sign-in code for a session. */
  appCodeMs: 60 * 1000,
  /** How long a connect code lasts, from making it to the device's session. */
  connectCodeMs: 5 * 60 * 1000,
  authAgeSeconds: 5 * 60,
  clockSkewSeconds: 60,
  /** Live connections at once, for each person. */
  sockets: 32,
  /** The saved chat list: the entries and bytes of one save, and the rows of one answer and person. */
  savedEntries: 50,
  savedBytes: 128 * 1024,
  savedListed: 1000,
  savedPerPerson: 5000,
  /** Reads and saves of that list a minute, for each person. */
  savedPerMinute: 120,
  /** Sessions at once for each person: every start and sign-in looks at all of them. */
  sessionsPerPerson: 100,
  /** The largest answers of a computer read into the memory that everyone shares. */
  statusBytes: 64 * 1024,
  watchBytes: 16 * 1024 * 1024,
  /**
   * How long a computer may take to start answering before it counts as offline: the computer
   * list, the watch's chat list, a WebSocket, and a read. Writes have no limit, because one that
   * is given up on may still have worked.
   */
  statusMs: 3000,
  /**
   * The computer list's wait for a computer that did not answer the last `silentAfter` times. It is
   * still asked for `statusMs`, so one that is back shows in a later list.
   */
  silentMs: 1000,
  silentAfter: 3,
  watchListMs: 5000,
  connectMs: 10_000,
  /**
   * The preview browser's own WebSocket. The first one installs the browser, and the computer
   * holds it for up to 45 s, plus the browser's start, before it says how far the install is.
   */
  previewConnectMs: 90_000,
  readMs: 30_000,
  windowMs: 60 * 1000,
  /** Voice typing: recordings a minute for each person, and the largest one in bytes. */
  voicePerMinute: 30,
  voiceBytes: 16 * 1024 * 1024,
  /** Tries to sign in or connect a device. No shared cap, so a stranger cannot lock everyone else out. */
  signInPerIp: 10,
  connectPerIp: 60,
  connectCodesPerSession: 10,
  anonymousPerIp: 60,
  anonymousOverall: 300,
  perSession: 3000,
};

export interface Env {
  ASSETS: Fetcher;
  GATE: DurableObjectNamespace;
  /** apps/ai/settings.json. Unchecked: read it with `settingsOf`. */
  GATE_SETTINGS?: unknown;
  [voice: `GROQ_API_KEY${string}`]: string | undefined;
  [webhook: `MONITOR_WEBHOOK${string}`]: string | undefined;
  /** One pair per computer, named by `bindingName`. Without either the computer is offline. */
  [service: `COMPUTER_${string}`]: Fetcher | undefined;
  [token: `MESH_TOKEN_${string}`]: string | undefined;
  [token: `${typeof OLD_TOKEN_SECRET}${string}`]: string | undefined;
}

let last: { raw: unknown; checked: Checked } | undefined;

/** The settings, or null when any is missing or wrong. Nobody may be let in without them. */
export function settingsOf(env: Env): Settings | null {
  const raw = env.GATE_SETTINGS;
  if (!last || last.raw !== raw) {
    last = { raw, checked: checkSettings(parsed(raw)) };
    if ("problems" in last.checked)
      console.error("gate_settings", last.checked.problems.join("; "));
  }
  return "settings" in last.checked ? last.checked.settings : null;
}

/** wrangler sends an object. A `.dev.vars` file can only hold text. */
function parsed(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export type ComputerFetch = (path: string, init: RequestInit) => Promise<Response>;

/** What differs between production (index.ts) and local use. */
export interface GateConfig<E extends Env = Env> {
  /** The one origin this request may belong to, or null for a host that is not ours. */
  origin(url: URL, settings: Settings): string | null;
  /** Whether a plain http request may be sent to the same address over https. */
  upgradeHttp?: boolean;
  cookie: { name: string; secure: boolean };
  /** The verified, allowed email of an ID token, or null for every refusal. */
  verify(idToken: string, settings: Settings): Promise<string | null>;
  computer(env: E, id: string): ComputerFetch | null;
  /** More sign-in page settings and connect-src sources. */
  extra?(env: E): { page: Record<string, string>; connect: string };
}
