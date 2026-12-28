export const COMPUTERS = ["pc", "mac"] as const;
export type ComputerId = (typeof COMPUTERS)[number];

/** The only accounts that may sign in. Exact match after lowercasing. */
export const ALLOWED_EMAILS: readonly string[] = ["owner@kite.example", "owner.two@example.net"];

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
  sockets: 32,
  /**
   * How long a computer may take to start answering before it counts as offline: the computer
   * list, the watch's chat list, a WebSocket, and a read. Writes have no limit, because one that
   * is given up on may still have worked.
   */
  statusMs: 3000,
  watchListMs: 5000,
  connectMs: 10_000,
  /**
   * The preview browser's own WebSocket. The first one installs the browser, and the computer
   * holds it for up to 45 s, plus the browser's start, before it says how far the install is.
   */
  previewConnectMs: 90_000,
  readMs: 30_000,
  windowMs: 60 * 1000,
  /** Voice typing: recordings a minute, for everyone together, and the largest one in bytes. */
  voicePerMinute: 30,
  voiceBytes: 16 * 1024 * 1024,
  signInPerIp: 10,
  signInOverall: 30,
  /** Tries to connect a device. No shared cap, so a stranger cannot lock everyone else out. */
  connectPerIp: 60,
  connectCodesPerSession: 10,
  anonymousPerIp: 60,
  anonymousOverall: 300,
  perSession: 3000,
};

export interface Env {
  ASSETS: Fetcher;
  GATE: DurableObjectNamespace;
  FIREBASE_API_KEY?: string;
  FIREBASE_AUTH_DOMAIN?: string;
  FIREBASE_APP_ID?: string;
  COMPUTER_PC?: Fetcher;
  COMPUTER_MAC?: Fetcher;
  T3_TOKEN_PC?: string;
  T3_TOKEN_MAC?: string;
  GROQ_API_KEY?: string;
}

export type ComputerFetch = (path: string, init: RequestInit) => Promise<Response>;

/** What differs between production (index.ts) and local use. */
export interface GateConfig<E extends Env = Env> {
  /** The one origin this request may belong to, or null for a host that is not ours. */
  origin(url: URL): string | null;
  /** Whether a plain http request may be sent to the same address over https. */
  upgradeHttp?: boolean;
  cookie: { name: string; secure: boolean };
  projectId: string;
  /** The verified, allowed email of an ID token, or null for every refusal. */
  verify(idToken: string): Promise<string | null>;
  computer(env: E, id: ComputerId): ComputerFetch | null;
  /** More sign-in page settings and connect-src sources. */
  extra?(env: E): { page: Record<string, string>; connect: string };
}
