import { DurableObject } from "cloudflare:workers";
import { type Env, type GateConfig, LIMITS, settingsOf } from "./config.ts";
import { json } from "./http.ts";
import { computer, offline, requestHeaders } from "./proxy.ts";
import type { Settings } from "./settings.ts";
import { type WatchInput, type WatchReply, watchCall } from "./watch.ts";

export type Use =
  | { state: "ok"; email: string; expiresAt: number }
  | { state: "none" }
  | { state: "limited" };

type Session = { email: string; created: number; seen: number };
type Live = { hash: string; upstream: WebSocket };

const SIGNED_OUT_CODE = 4401;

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

const expiry = (session: Session) =>
  Math.min(session.created + LIMITS.sessionMs, session.seen + LIMITS.idleMs);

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
         CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, start INTEGER NOT NULL, n INTEGER NOT NULL);`,
      );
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

    /**
     * `parent` is the phone's session when this one is for its watch. The two are one sign-in: they
     * share its age and idle time, and the watch's ends with the phone's. Null if that has ended.
     */
    async create(
      email: string,
      previous: string | null,
      parent: string | null = null,
    ): Promise<string | null> {
      const token = newToken();
      const hash = await sha256(token);
      const now = Date.now();
      if (previous) this.end(previous);
      const from = parent === null ? null : this.find(parent);
      if (parent !== null && !from) return null;
      this.ctx.storage.sql.exec(
        "DELETE FROM sessions WHERE created <= ? OR seen <= ?",
        now - LIMITS.sessionMs,
        now - LIMITS.idleMs,
      );
      this.ctx.storage.sql.exec(
        "INSERT INTO sessions (hash, email, created, seen) VALUES (?, ?, ?, ?)",
        hash,
        email,
        from?.created ?? now,
        from?.seen ?? now,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM children WHERE hash NOT IN (SELECT hash FROM sessions)",
      );
      if (parent !== null)
        this.ctx.storage.sql.exec(
          "INSERT INTO children (hash, parent) VALUES (?, ?)",
          hash,
          parent,
        );
      return token;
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
      if (expiry(session) > Date.now() && this.settings.allowedEmails.includes(session.email)) {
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
        return { state: "none" };
      }
      const now = Date.now();
      let window = this.busy.get(hash);
      if (!window || now - window.start >= LIMITS.windowMs) {
        window = { start: now, n: 0 };
        this.busy.set(hash, window);
      }
      if (++window.n > LIMITS.perSession) return { state: "limited" };
      if (active) this.touch(hash, session);
      return { state: "ok", email: session.email, expiresAt: session.created + LIMITS.sessionMs };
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
      this.busy.delete(hash);
      this.drop((live) => live.hash === hash);
      for (const child of children) this.end(child.hash);
    }

    endAll(): void {
      this.ctx.storage.sql.exec("DELETE FROM sessions");
      this.ctx.storage.sql.exec("DELETE FROM children");
      this.ctx.storage.sql.exec("DELETE FROM one_time_codes");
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
        const session = this.find(hash);
        if (session) next = Math.min(next, expiry(session));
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
      let response: Response;
      this.connecting++;
      try {
        response = await upstream.send(url.pathname.slice(id.length + 1) + url.search, {
          headers,
          redirect: "manual",
        });
      } catch {
        return offline();
      } finally {
        this.connecting--;
      }
      const far = response.webSocket;
      if (response.status !== 101 || !far) {
        await response.body?.cancel();
        return json(502, { error: "computer_refused" });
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
