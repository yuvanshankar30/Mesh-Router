import { DurableObject } from "cloudflare:workers";
import { deviceName } from "./claims.ts";
import { type Env, type GateConfig, LIMITS, settingsOf } from "./config.ts";
import { computerStatus } from "./health.ts";
import { json } from "./http.ts";
import {
  flushMonitor,
  monitorBatch,
  monitorDue,
  observeMonitor,
  sendAlert,
  webhookAddress,
  type MonitorState,
} from "./monitor.ts";
import { computer, offline, requestHeaders, startsWithin } from "./proxy.ts";
import type { Settings } from "./settings.ts";
import { type WatchInput, type WatchReply, watchCall } from "./watch.ts";

/** `device` was connected with a code, `watch` was vouched for by a phone, `website` is the rest. */
type Kind = "website" | "device" | "watch";

export type Use =
  | {
      state: "ok";
      kind: Kind;
      email: string;
      createdAt: number;
      expiresAt: number;
      endsAt: number;
    }
  | { state: "none"; removed: boolean }
  | { state: "limited" };

/** A new session's token, and the seconds its cookie may last. */
export type Fresh = { token: string; maxAge: number };

export type CodeState = {
  state: "none" | "open" | "waiting" | "approved";
  name: string | null;
  number: string | null;
};

type Session = { email: string; created: number; seen: number };
type Connect = {
  parent: string;
  email: string;
  created: number;
  challenge: string | null;
  name: string | null;
  number: string | null;
  approved: number;
};
type Live = { hash: string; upstream: WebSocket };

const SIGNED_OUT_CODE = 4401;
const PORT_REFUSED = "x-t3-tunnel-port-refused";

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

export const newToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** PKCE S256: what the app shows first, of the secret it keeps until the end. */
export async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

const fourDigits = () =>
  String((crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % 10_000).padStart(4, "0");

function close(socket: WebSocket, code?: number, reason?: string): void {
  try {
    // These codes describe a close and may not be sent.
    if (code === undefined || code === 1005) socket.close();
    else if (code === 1006 || code === 1015) socket.close(1011);
    else socket.close(code, reason);
  } catch {
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }
}

/** The single object that owns sessions, rate limits and every relayed WebSocket. */
export function gateClass<E extends Env>(config: GateConfig<E>) {
  return class Gate extends DurableObject<E> {
    readonly sockets = new Map<WebSocket, Live>();
    readonly busy = new Map<string, { start: number; n: number }>();
    connecting = 0;
    private monitorRunning = false;
    readonly settings: Settings;

    constructor(ctx: DurableObjectState, env: E) {
      super(ctx, env);
      const settings = settingsOf(env);
      if (!settings) throw new Error("The settings are missing or wrong");
      this.settings = settings;
      ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS children (hash TEXT PRIMARY KEY, parent TEXT NOT NULL);
         DROP TABLE IF EXISTS app_codes;
         DROP TABLE IF EXISTS sign_in_codes;
         CREATE TABLE IF NOT EXISTS one_time_codes (hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, email TEXT NOT NULL, created INTEGER NOT NULL, parent TEXT);
         CREATE TABLE IF NOT EXISTS devices (hash TEXT PRIMARY KEY, name TEXT NOT NULL, removed INTEGER);
         CREATE TABLE IF NOT EXISTS connects (parent TEXT PRIMARY KEY, hash TEXT NOT NULL, email TEXT NOT NULL, created INTEGER NOT NULL, challenge TEXT, name TEXT, number TEXT, approved INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, start INTEGER NOT NULL, n INTEGER NOT NULL);`,
      );
    }

    /** Cron calls this RPC directly. It is not a browser route. */
    async monitorComputers(scheduledTime: number): Promise<void> {
      const monitoring = this.settings.monitoring;
      if (!monitoring || this.monitorRunning) return;
      const address = webhookAddress(monitoring.format, this.env[monitoring.webhookSecret]);
      if (!address) return;
      this.monitorRunning = true;
      try {
        // At most 20 probes and 20 notifications in one invocation, even in a large copy.
        // Rotate through larger lists without any limit on the number of configured computers.
        const storage = this.ctx.storage;
        const computers = this.settings.computers;
        const tickKey = "monitor:tick";
        const previous = await storage.get<{ slot: number; cursor: number }>(tickKey);
        const legacyCursor = previous ? 0 : ((await storage.get<number>("monitor:cursor")) ?? 0);
        const tick = monitorBatch(
          previous ?? { slot: -1, cursor: legacyCursor },
          scheduledTime,
          computers.length,
        );
        if (!tick) return;
        await storage.put(tickKey, tick.next);
        const probes = [];
        for (let start = 0; start < tick.indices.length; start += 4) {
          probes.push(
            ...(await Promise.all(
              tick.indices.slice(start, start + 4).map(async (index) => {
                const entry = computers[index]!;
                const status = await computerStatus(config, this.env, entry);
                const key = `monitor:computer:${entry.id}:${entry.vpcServiceId}`;
                const save = (state: MonitorState) => storage.put(key, state);
                const previousState = await storage.get<MonitorState>(key);
                const state = observeMonitor(
                  previousState,
                  status.online && !("problem" in status),
                  scheduledTime,
                );
                if (state !== previousState) await save(state);
                return { state, save, label: `${this.settings.workerName}: ${entry.label}` };
              }),
            )),
          );
        }
        // Complete the checks and save all transitions before contacting the receiver.
        const due = probes
          .filter(({ state }) => monitorDue(state, scheduledTime))
          .sort(
            (a, b) =>
              (a.state.pending?.[0]?.since ?? a.state.since) -
              (b.state.pending?.[0]?.since ?? b.state.since),
          )
          .slice(0, 4);
        await Promise.all(
          due.map(({ state, save, label }) =>
            flushMonitor(state, scheduledTime, label, save, (message) =>
              sendAlert(monitoring.format, address, message),
            ),
          ),
        );
      } finally {
        this.monitorRunning = false;
      }
    }

    /** Counts one hit in a one-minute window; false once the window is full. */
    count(key: string, max: number): boolean {
      const now = Date.now();
      const sql = this.ctx.storage.sql;
      sql.exec("DELETE FROM rate WHERE start <= ?", now - LIMITS.windowMs);
      const row = sql.exec<{ n: number }>("SELECT n FROM rate WHERE key = ?", key).toArray()[0];
      if (row && row.n >= max) return false;
      sql.exec(
        "INSERT INTO rate (key, start, n) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET n = n + 1",
        key,
        now,
      );
      return true;
    }

    signInAllowed(ip: string): boolean {
      // Per address first, so one blocked address does not use up everyone's share.
      return (
        this.count(`signin:${ip}`, LIMITS.signInPerIp) && this.count("signin", LIMITS.signInOverall)
      );
    }

    connectAllowed(ip: string): boolean {
      return this.count(`connect:${ip}`, LIMITS.connectPerIp);
    }

    /**
     * `parent` is the phone's session when this one is for its watch. The two are one sign-in: they
     * share its age and idle time, and the watch's ends with the phone's. Null if that has ended.
     */
    async create(
      email: string,
      previous: string | null,
      parent: string | null = null,
    ): Promise<Fresh | null> {
      const token = newToken();
      const hash = await sha256(token);
      if (previous) this.end(previous);
      const from = parent === null ? null : this.find(parent);
      if (parent !== null && !from) return null;
      this.insert(hash, email, from ?? undefined);
      if (parent !== null)
        this.ctx.storage.sql.exec(
          "INSERT INTO children (hash, parent) VALUES (?, ?)",
          hash,
          parent,
        );
      return { token, maxAge: this.secondsLeft(hash) };
    }

    /** Clears away what is over, each session by its own times. */
    sweep(): void {
      const sql = this.ctx.storage.sql;
      for (const { hash } of sql.exec<{ hash: string }>("SELECT hash FROM sessions").toArray())
        this.find(hash);
      sql.exec(
        "DELETE FROM devices WHERE removed <= ? OR (removed IS NULL AND hash NOT IN (SELECT hash FROM sessions))",
        Date.now() - LIMITS.removedMs,
      );
    }

    insert(hash: string, email: string, from?: Session): void {
      const now = Date.now();
      this.sweep();
      this.ctx.storage.sql.exec(
        "INSERT INTO sessions (hash, email, created, seen) VALUES (?, ?, ?, ?)",
        hash,
        email,
        from?.created ?? now,
        from?.seen ?? now,
      );
    }

    /**
     * A one-time code for the phone app, or for its watch when `parent` names the phone's session.
     * Worthless without the secret behind `challenge`.
     */
    async createAppCode(
      email: string,
      challenge: string,
      parent: string | null = null,
    ): Promise<string> {
      const code = newToken();
      const now = Date.now();
      const sql = this.ctx.storage.sql;
      sql.exec("DELETE FROM one_time_codes WHERE created <= ?", now - LIMITS.appCodeMs);
      sql.exec(
        "INSERT INTO one_time_codes (hash, challenge, email, created, parent) VALUES (?, ?, ?, ?, ?)",
        await sha256(code),
        challenge,
        email,
        now,
        parent,
      );
      return code;
    }

    /** Uses up the code, right or wrong, and returns whose it was. */
    async redeemAppCode(
      code: string,
      verifier: string,
    ): Promise<{ email: string; parent: string | null } | null> {
      const [hash, challenge] = await Promise.all([sha256(code), challengeOf(verifier)]);
      const row = this.ctx.storage.sql
        .exec<{ challenge: string; email: string; created: number; parent: string | null }>(
          "DELETE FROM one_time_codes WHERE hash = ? RETURNING challenge, email, created, parent",
          hash,
        )
        .toArray()[0];
      if (!row || row.challenge !== challenge) return null;
      if (Date.now() - row.created >= LIMITS.appCodeMs) return null;
      return this.settings.allowedEmails.includes(row.email)
        ? { email: row.email, parent: row.parent }
        : null;
    }

    /** A code that connects one device. It replaces the older one this browser session made. */
    async createConnectCode(email: string, parent: string): Promise<string | null> {
      const code = newToken();
      const hash = await sha256(code);
      if (!this.find(parent)) return null;
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO connects (parent, hash, email, created) VALUES (?, ?, ?, ?)",
        parent,
        hash,
        email,
        Date.now(),
      );
      return code;
    }

    /** The connect code of a browser session, or the one with this hash, if it still counts. */
    connectCode(by: "parent" | "hash", value: string): Connect | null {
      const row = this.ctx.storage.sql
        .exec<Connect>(
          `SELECT parent, email, created, challenge, name, number, approved FROM connects WHERE ${by} = ?`,
          value,
        )
        .toArray()[0];
      if (!row || Date.now() - row.created >= LIMITS.connectCodeMs) return null;
      return this.find(row.parent) && this.settings.allowedEmails.includes(row.email) ? row : null;
    }

    codeState(parent: string): CodeState {
      const row = this.connectCode("parent", parent);
      if (!row) return { state: "none", name: null, number: null };
      const state = row.approved ? "approved" : row.challenge === null ? "open" : "waiting";
      return { state, name: row.name, number: row.number };
    }

    /** The first device to show a code gets it. Asking again gives the same number. */
    async claimConnectCode(code: string, challenge: string, name: string): Promise<string | null> {
      const hash = await sha256(code);
      const row = this.connectCode("hash", hash);
      if (!row) return null;
      if (row.challenge !== null) return row.challenge === challenge ? row.number : null;
      const number = fourDigits();
      this.ctx.storage.sql.exec(
        "UPDATE connects SET challenge = ?, name = ?, number = ? WHERE hash = ?",
        challenge,
        deviceName(name),
        number,
        hash,
      );
      return number;
    }

    approveConnectCode(parent: string, number: string): boolean {
      const row = this.connectCode("parent", parent);
      if (!row || row.number === null || row.number !== number) return false;
      this.ctx.storage.sql.exec("UPDATE connects SET approved = 1 WHERE parent = ?", parent);
      return true;
    }

    /** Swaps an approved code for the device's session. `previous` is the one it had before. */
    async finishConnect(
      code: string,
      verifier: string,
      previous: string | null,
    ): Promise<Fresh | "waiting" | null> {
      const token = newToken();
      const [hash, challenge, fresh] = await Promise.all([
        sha256(code),
        challengeOf(verifier),
        sha256(token),
      ]);
      // No await below: signing out everywhere must fall before all of this or after it.
      const row = this.connectCode("hash", hash);
      if (!row || row.challenge !== challenge) return null;
      if (!row.approved) return "waiting";
      const sql = this.ctx.storage.sql;
      sql.exec("DELETE FROM connects WHERE hash = ?", hash);
      if (previous) this.end(previous);
      this.insert(fresh, row.email);
      sql.exec("INSERT INTO devices (hash, name) VALUES (?, ?)", fresh, row.name ?? "Device");
      return { token, maxAge: this.secondsLeft(fresh) };
    }

    /** Everything signed in, browsers too. A watch shows as part of its phone. */
    devices(own: string) {
      const sql = this.ctx.storage.sql;
      return sql
        .exec<{ hash: string }>(
          "SELECT hash FROM sessions WHERE hash NOT IN (SELECT hash FROM children) ORDER BY seen DESC",
        )
        .toArray()
        .flatMap(({ hash }) => {
          const session = this.find(hash);
          if (!session) return [];
          return {
            id: hash,
            name: this.nameOf(hash),
            email: session.email,
            createdAt: new Date(session.created).toISOString(),
            seenAt: new Date(session.seen).toISOString(),
            current: hash === own,
            watch: sql.exec("SELECT 1 FROM children WHERE parent = ?", hash).toArray().length > 0,
          };
        });
    }

    /** Ends a session, and remembers that a person did so: the device then deletes its chats. */
    remove(hash: string): void {
      if (!this.find(hash)) return;
      this.ctx.storage.sql.exec(
        "UPDATE devices SET removed = ? WHERE hash = ? AND removed IS NULL",
        Date.now(),
        hash,
      );
      this.end(hash);
    }

    wasRemoved(hash: string): boolean {
      return (
        this.ctx.storage.sql
          .exec(
            "SELECT 1 FROM devices WHERE hash = ? AND removed > ?",
            hash,
            Date.now() - LIMITS.removedMs,
          )
          .toArray().length > 0
      );
    }

    voiceAllowed(): boolean {
      return this.count("voice", LIMITS.voicePerMinute);
    }

    /** The Apple Watch's calls. Here, not in the Worker: a computer's answers can be megabytes. */
    async watch(hash: string, action: string, input: WatchInput): Promise<WatchReply> {
      if (!this.find(hash)) return { status: 401, body: { error: "signed_out" } };
      if (this.sockets.size + this.connecting >= LIMITS.sockets)
        return { status: 503, body: { error: "too_many_sockets" } };
      this.connecting++;
      try {
        return await watchCall(config, this.env, this.settings.computers, action, input);
      } finally {
        this.connecting--;
      }
    }

    /** The session behind a hash, if it still stands. Ends it (and its sockets) if not. */
    find(hash: string): Session | null {
      const session = this.ctx.storage.sql
        .exec<Session>("SELECT email, created, seen FROM sessions WHERE hash = ?", hash)
        .toArray()[0];
      if (!session) return null;
      if (this.times(hash).endsAt > Date.now() && this.settings.allowedEmails.includes(session.email)) {
        const parent = this.parentOf(hash);
        if (parent === null || this.find(parent)) return session;
      }
      this.end(hash);
      return null;
    }

    parentOf(hash: string): string | null {
      const row = this.ctx.storage.sql
        .exec<{ parent: string }>("SELECT parent FROM children WHERE hash = ?", hash)
        .toArray()[0];
      return row?.parent ?? null;
    }

    /** The name of a device connected with a code; null for any other session. */
    nameOf(hash: string): string | null {
      const row = this.ctx.storage.sql
        .exec<{ name: string }>("SELECT name FROM devices WHERE hash = ? AND removed IS NULL", hash)
        .toArray()[0];
      return row?.name ?? null;
    }

    kindOf(hash: string): Kind {
      if (this.parentOf(hash) !== null) return "watch";
      return this.nameOf(hash) === null ? "website" : "device";
    }

    /** When any session ends. A watch has no times of its own: its phone's count. */
    times(hash: string): { expiresAt: number; endsAt: number } {
      let top = hash;
      for (let up = this.parentOf(top); up !== null; up = this.parentOf(top)) top = up;
      const session = this.ctx.storage.sql
        .exec<Session>("SELECT email, created, seen FROM sessions WHERE hash = ?", top)
        .toArray()[0];
      if (!session) return { expiresAt: 0, endsAt: 0 };
      const device = this.nameOf(top) !== null;
      const expiresAt = session.created + (device ? LIMITS.deviceSessionMs : LIMITS.sessionMs);
      const idleAt = session.seen + (device ? LIMITS.deviceIdleMs : LIMITS.idleMs);
      return { expiresAt, endsAt: Math.min(expiresAt, idleAt) };
    }

    /** Rounded up, so that a new session's cookie gets its whole time. */
    secondsLeft(hash: string): number {
      return Math.max(0, Math.ceil((this.times(hash).expiresAt - Date.now()) / 1000));
    }

    touch(hash: string, session: Session): void {
      const now = Date.now();
      if (now - session.seen < LIMITS.touchMs) return;
      for (let one: string | null = hash; one !== null; one = this.parentOf(one))
        this.ctx.storage.sql.exec("UPDATE sessions SET seen = ? WHERE hash = ?", now, one);
    }

    /**
     * Checks one request. `meter` counts it against the signed-out limits. Only `active`, the
     * page's report of a person's input, renews the idle time: an open tab sends requests alone.
     */
    use(hash: string | null, ip: string, meter: boolean, active = false): Use {
      const session = hash ? this.find(hash) : null;
      if (!hash || !session) {
        if (
          meter &&
          !(
            this.count(`anon:${ip}`, LIMITS.anonymousPerIp) &&
            this.count("anon", LIMITS.anonymousOverall)
          )
        )
          return { state: "limited" };
        return { state: "none", removed: hash !== null && this.wasRemoved(hash) };
      }
      const now = Date.now();
      let window = this.busy.get(hash);
      if (!window || now - window.start >= LIMITS.windowMs) {
        window = { start: now, n: 0 };
        this.busy.set(hash, window);
      }
      if (++window.n > LIMITS.perSession) return { state: "limited" };
      if (active) this.touch(hash, session);
      return {
        state: "ok",
        kind: this.kindOf(hash),
        email: session.email,
        createdAt: session.created,
        ...this.times(hash),
      };
    }

    /** Ends a session, and those of the watches it vouched for. */
    end(hash: string): void {
      const sql = this.ctx.storage.sql;
      const children = sql
        .exec<{ hash: string }>("SELECT hash FROM children WHERE parent = ?", hash)
        .toArray();
      sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
      sql.exec("DELETE FROM children WHERE hash = ? OR parent = ?", hash, hash);
      sql.exec("DELETE FROM one_time_codes WHERE parent = ?", hash);
      sql.exec("DELETE FROM connects WHERE parent = ?", hash);
      sql.exec("DELETE FROM devices WHERE hash = ? AND removed IS NULL", hash);
      this.busy.delete(hash);
      this.drop((live) => live.hash === hash);
      for (const child of children) this.end(child.hash);
    }

    endAll(): void {
      // First, so a device whose time was already up does not count as removed.
      this.sweep();
      this.ctx.storage.sql.exec("DELETE FROM sessions");
      this.ctx.storage.sql.exec("DELETE FROM children");
      this.ctx.storage.sql.exec("DELETE FROM one_time_codes");
      this.ctx.storage.sql.exec("DELETE FROM connects");
      this.ctx.storage.sql.exec("UPDATE devices SET removed = ? WHERE removed IS NULL", Date.now());
      this.busy.clear();
      this.drop(() => true);
    }

    drop(which: (live: Live) => boolean): void {
      for (const [client, live] of this.sockets) {
        if (!which(live)) continue;
        this.sockets.delete(client);
        close(client, SIGNED_OUT_CODE, "signed_out");
        close(live.upstream, 1000);
      }
    }

    /** Wakes up when the first session with a live socket is due to expire. */
    async arm(): Promise<void> {
      let next = Number.POSITIVE_INFINITY;
      for (const hash of new Set([...this.sockets.values()].map((live) => live.hash))) {
        if (this.find(hash)) next = Math.min(next, this.times(hash).endsAt);
      }
      if (next !== Number.POSITIVE_INFINITY) await this.ctx.storage.setAlarm(next);
    }

    override async alarm(): Promise<void> {
      await this.arm();
    }

    /** WebSocket relay. Only the Worker can call this; it has checked Origin and the path. */
    override async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const id = this.settings.computers.find((known) =>
        url.pathname.startsWith(`/${known.id}/`),
      )?.id;
      const hash = request.headers.get("x-gate-session");
      if (!id || !hash || !this.find(hash)) return json(401, { error: "signed_out" });
      if (this.sockets.size + this.connecting >= LIMITS.sockets)
        return json(503, { error: "too_many_sockets" });
      const upstream = computer(config, this.env, id);
      if (!upstream) return offline();

      const headers = requestHeaders(request.headers, upstream.token);
      headers.set("upgrade", "websocket");
      // Asked for by the gate itself, never copied from the browser. A list of 500 chats is 300 KB without it.
      headers.set("sec-websocket-extensions", "permessage-deflate");
      let response: Response;
      this.connecting++;
      try {
        const path = url.pathname.slice(id.length + 1) + url.search;
        const preview = path.split("?", 1)[0] === "/api/preview-stream/ws";
        const limit = preview ? LIMITS.previewConnectMs : LIMITS.connectMs;
        response = await startsWithin(limit, (signal) =>
          upstream.send(path, { headers, redirect: "manual", signal }),
        );
      } catch {
        return offline();
      } finally {
        this.connecting--;
      }
      const far = response.webSocket;
      if (response.status !== 101 || !far) {
        await response.body?.cancel();
        // Lets the phone's preview tell a dead port from a computer that is out of reach.
        const port = response.headers.has(PORT_REFUSED) ? { [PORT_REFUSED]: "1" } : undefined;
        return json(502, { error: "computer_refused" }, port);
      }
      far.binaryType = "arraybuffer";
      far.accept();
      // The session may have ended while the computer was answering.
      const session = this.find(hash);
      if (!session) {
        close(far, 1000);
        return json(401, { error: "signed_out" });
      }

      const [browser, near] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
      near.binaryType = "arraybuffer";
      near.accept();
      this.sockets.set(near, { hash, upstream: far });
      const forward = (to: WebSocket, data: string | ArrayBuffer) => {
        if (!this.sockets.has(near)) return;
        try {
          to.send(data);
        } catch {
          this.sockets.delete(near);
          close(near, 1011);
          close(far, 1011);
        }
      };
      near.addEventListener("message", (event) => {
        if (this.find(hash)) forward(far, event.data as string | ArrayBuffer);
      });
      far.addEventListener("message", (event) => forward(near, event.data as string | ArrayBuffer));
      const ended = (other: WebSocket) => (event: { code?: number; reason?: string }) => {
        this.sockets.delete(near);
        close(other, event.code, event.reason);
      };
      near.addEventListener("close", ended(far));
      far.addEventListener("close", ended(near));
      near.addEventListener("error", () => ended(far)({ code: 1011 }));
      far.addEventListener("error", () => ended(near)({ code: 1011 }));
      await this.arm();

      const chosen = response.headers.get("sec-websocket-protocol");
      return new Response(null, {
        status: 101,
        webSocket: browser,
        headers: chosen ? { "sec-websocket-protocol": chosen } : {},
      });
    }
  };
}
