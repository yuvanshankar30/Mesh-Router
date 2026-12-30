import { type Env, type GateConfig, LIMITS, settingsOf } from "./config.ts";
import { type Fresh, gateClass, sha256 } from "./gate.ts";
import { computerStatus } from "./health.ts";
import { addressOf, appCsp, empty, json, NO_CONTENT_CSP, secure, signInCsp } from "./http.ts";
import { proxy, target } from "./proxy.ts";
import { savedChange } from "./saved.ts";
import { type Computer, computersOf, type Settings, voiceName } from "./settings.ts";
import { transcribe } from "./voice.ts";
import type { WatchInput } from "./watch.ts";

const SIGN_IN_FILES = new Set(["/signin/signin.js", "/signin/signin.css", "/signin/inter.woff2"]);
const MAX_BODY = 8192;
const WATCH_SEND = "/gate/watch/send";
/** A prompt spoken on the watch for its full five minutes, in any script. */
const MAX_PROMPT = 65_536;
/** The phone app opens this page in the system's sign-in sheet, also while a browser is signed in. */
const APP_SIGN_IN = "/signin/app";
/** Where a signed-in browser makes the code that connects an iPhone or a Mac app. */
const CONNECT = "/signin/connect";
/** 32 random bytes as base64url: session tokens, app codes, and the app's secret and its hash. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const signedOut = (removed = false) =>
  json(401, { error: "signed_out", ...(removed ? { removed } : {}) });
const limited = () => json(429, { error: "rate_limited" });
const notFound = () => json(404, { error: "not_found" });
const refused = () => json(403, { error: "refused" });

export function createGate<E extends Env>(config: GateConfig<E>) {
  const Gate = gateClass(config);
  type Stub = DurableObjectStub & InstanceType<typeof Gate>;
  let scriptHashes: Promise<string[]> | undefined;

  const cookie = (value: string, maxAge: number) =>
    `${config.cookie.name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.cookie.secure ? "; Secure" : ""}`;

  const welcome = ({ token, maxAge }: Fresh) => empty(204, { "set-cookie": cookie(token, maxAge) });

  function readToken(request: Request): string | null {
    for (const part of (request.headers.get("cookie") ?? "").split(";")) {
      const [name, value] = part.trim().split("=", 2);
      if (name === config.cookie.name) return value && TOKEN.test(value) ? value : null;
    }
    return null;
  }

  /** A JSON body of at most `max` bytes, or null for anything else. */
  async function readJson(request: Request, max: number): Promise<unknown> {
    if (!request.body) return null;
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  }

  /** The named strings of a small JSON body, or null if any is missing. Other fields stay unchecked. */
  async function readBody<K extends string>(
    request: Request,
    ...names: K[]
  ): Promise<Record<K, string> | null> {
    const max = new URL(request.url).pathname === WATCH_SEND ? MAX_PROMPT : MAX_BODY;
    const body = (await readJson(request, max)) as Record<string, unknown> | null;
    return names.every((name) => typeof body?.[name] === "string")
      ? (body as Record<K, string>)
      : null;
  }

  const asset = (env: E, request: Request, path: string) => {
    const headers = new Headers();
    for (const name of ["if-none-match", "range"]) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    return env.ASSETS.fetch(
      new Request(new URL(path, request.url), { method: request.method, headers }),
    );
  };

  async function signInPage(
    env: E,
    request: Request,
    { firebase }: Settings,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const extra = config.extra?.(env);
    const settings = JSON.stringify({ ...firebase, ...extra?.page });
    const page = await env.ASSETS.fetch(new URL("/signin/index.html", request.url));
    if (!page.ok) throw new Error("The sign-in page is missing");
    const escaped = settings
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;");
    const type = { "content-type": "text/html; charset=utf-8" };
    const headers = secure(new Headers({ ...type, ...extraHeaders }), {
      csp: signInCsp(firebase.authDomain, extra?.connect),
    });
    const html = (await page.text()).replace("{{CONFIG}}", () => escaped);
    return new Response(request.method === "HEAD" ? null : html, { headers });
  }

  async function hashes(env: E, request: Request): Promise<string[]> {
    scriptHashes ??= env.ASSETS.fetch(new URL("/_gate/csp.json", request.url)).then(
      async (response) => {
        if (!response.ok) throw new Error("The script hashes are missing");
        return ((await response.json()) as { scripts: string[] }).scripts;
      },
    );
    try {
      return await scriptHashes;
    } catch (error) {
      scriptHashes = undefined;
      throw error;
    }
  }

  /**
   * Cloudflare packs nothing marked no-transform, and the app's page is read again on every load.
   * The Worker's runtime packs a body whose headers say gzip.
   */
  function packPage(request: Request, response: Response): Response {
    const page = response.headers.get("content-type")?.toLowerCase().startsWith("text/html");
    if (!page || response.status !== 200 || request.method !== "GET") return response;
    // The edge rewrites the header; what the browser really sent is beside it.
    const accepts =
      (request.cf?.clientAcceptEncoding as string | undefined) ??
      request.headers.get("accept-encoding") ??
      "";
    if (!/\bgzip\b/.test(accepts)) return response;
    const headers = new Headers(response.headers);
    headers.set("content-encoding", "gzip");
    headers.set("vary", "accept-encoding");
    headers.delete("content-length");
    return new Response(response.body, { status: 200, headers });
  }

  function withHeaders(response: Response, csp: string, path: string): Response {
    const headers = new Headers(response.headers);
    // The one document the app itself frames.
    const framed = path === "/epub-preview.html";
    const hashed = path.startsWith("/assets/") && (response.ok || response.status === 304);
    secure(headers, {
      csp: framed ? csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'") : csp,
      frame: framed ? "SAMEORIGIN" : "DENY",
      cache: hashed ? "private, max-age=31536000, immutable" : "no-store",
    });
    return new Response(response.body, { status: response.status, headers });
  }

  async function appFile(env: E, request: Request, path: string, origin: string) {
    if (path === "/_gate" || path.startsWith("/_gate/")) return notFound();
    const csp = appCsp(origin, await hashes(env, request), config.extra?.(env).connect);
    let file = path === "/" ? "/index.html" : path;
    let response = await asset(env, request, file);
    if (response.status === 404 && isPage(request) && !path.startsWith("/assets/")) {
      file = "/index.html";
      response = await asset(env, request, file);
    }
    if (response.status === 404) return notFound();
    return packPage(request, withHeaders(response, csp, file));
  }

  function isPage(request: Request): boolean {
    return (
      request.headers.get("sec-fetch-dest") === "document" ||
      (request.headers.get("accept") ?? "").includes("text/html")
    );
  }

  /**
   * How many times in a row a computer did not answer when listed. One stall of a busy computer must
   * not make it look off. Only in memory: a new Worker counts again.
   */
  const missed = new Map<string, number>();

  async function listed(env: E, entry: Computer, later: (work: Promise<unknown>) => void) {
    const { id, label } = entry;
    const asked = computerStatus(config, env, entry).then((status) => {
      if (status.online) missed.delete(id);
      else missed.set(id, (missed.get(id) ?? 0) + 1);
      return status;
    });
    if ((missed.get(id) ?? 0) < LIMITS.silentAfter) return asked;
    later(asked);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = new Promise<{ id: string; label: string; online: boolean }>((resolve) => {
      timer = setTimeout(() => resolve({ id, label, online: false }), LIMITS.silentMs);
    });
    try {
      return await Promise.race([asked, off]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** `problem: "token"` means the computer answers but refuses the gate's own token. */
  async function computers(
    env: E,
    own: readonly Computer[],
    later: (work: Promise<unknown>) => void,
  ): Promise<Response> {
    const list = await Promise.all(own.map((entry) => listed(env, entry, later)));
    return json(200, { computers: list });
  }

  /** The caller's saved chat list. The object checks whose rows and computers they are. */
  async function savedCall(stub: Stub, request: Request, hash: string): Promise<Response> {
    if (!(await stub.savedAllowed(hash))) return limited();
    if (request.method === "GET") {
      const rows = await stub.savedRows(hash);
      return rows ? json(200, { rows }) : signedOut();
    }
    if (request.method !== "POST") return notFound();
    const change = savedChange(await readJson(request, LIMITS.savedBytes), LIMITS.savedEntries);
    if (!change) return json(400, { error: "bad_request" });
    const done = await stub.saveRows(hash, change);
    if (done === "signed_out") return signedOut();
    return done === "saved" ? empty(204) : json(404, { error: "unknown_computer" });
  }

  /** http://meshrouter.example.com/x typed into a browser goes to https. Anything else stays refused. */
  function secureAddress(request: Request, url: URL, settings: Settings): Response | null {
    if (!config.upgradeHttp || url.protocol !== "http:") return null;
    if (request.method !== "GET" && request.method !== "HEAD") return null;
    const next = new URL(url);
    next.protocol = "https:";
    return config.origin(next, settings) ? empty(308, { location: next.href }) : null;
  }

  /** The website's own calls: it alone lets devices in, sees them and removes them. */
  async function deviceCall(
    stub: Stub,
    request: Request,
    call: string,
    hash: string,
    settings: Settings,
  ) {
    switch (call) {
      case "GET /gate/devices":
        return json(200, await stub.devices(hash));
      case "GET /gate/devices/code":
        return json(200, await stub.codeState(hash));
      case "POST /gate/devices/code": {
        if (!(await stub.count(`codes:${hash}`, LIMITS.connectCodesPerSession))) return limited();
        const body = await readBody(request, "idToken");
        const email = body ? await config.verify(body.idToken, settings) : null;
        const code = email ? await stub.createConnectCode(email, hash) : null;
        return code ? json(200, { code }) : refused();
      }
      case "POST /gate/devices/approve": {
        const body = await readBody(request, "number");
        return body && (await stub.approveConnectCode(hash, body.number)) ? empty(204) : refused();
      }
      case "POST /gate/devices/remove": {
        const body = await readBody(request, "id");
        if (!body) return json(400, { error: "bad_request" });
        await stub.remove(hash, body.id);
        return empty(204);
      }
      default:
        return notFound();
    }
  }

  async function route(
    request: Request,
    env: E,
    settings: Settings,
    later: (work: Promise<unknown>) => void,
  ): Promise<Response> {
    const url = new URL(request.url);
    const origin = config.origin(url, settings);
    if (!origin) return secureAddress(request, url, settings) ?? notFound();
    const path = url.pathname;
    const { method } = request;
    const read = method === "GET" || method === "HEAD";
    const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
    const isGate = path === "/gate" || path.startsWith("/gate/");
    const isEnv = path === "/env" || path.startsWith("/env/");

    if ((upgrade || !read) && request.headers.get("origin") !== origin)
      return path === "/gate/signin" || path.startsWith("/gate/app/")
        ? refused()
        : json(403, { error: "forbidden" });
    const site = request.headers.get("sec-fetch-site");
    const typed = site === "none" && request.headers.get("sec-fetch-mode") === "navigate";
    if ((isGate || isEnv) && site !== null && site !== "same-origin" && !typed)
      return json(403, { error: "forbidden" });

    const stub = env.GATE.get(env.GATE.idFromName("gate")) as Stub;
    const ip = addressOf(request.headers.get("cf-connecting-ip") ?? "unknown");
    const token = readToken(request);
    const hash = token ? await sha256(token) : null;

    if (path === "/gate/signin" && method === "POST") {
      if (!(await stub.signInAllowed(ip))) return limited();
      const body = await readBody(request, "idToken");
      const email = body ? await config.verify(body.idToken, settings) : null;
      if (!email) return refused();
      const fresh = await stub.create(email, hash);
      return fresh ? welcome(fresh) : refused();
    }

    // The phone app's sign-in: the page trades a Google sign-in for a one-time code, and the app
    // trades the code, with the secret only it holds, for the same session a browser gets.
    if (path === "/gate/app/code" && method === "POST") {
      if (!(await stub.signInAllowed(ip))) return limited();
      const body = await readBody(request, "idToken", "challenge");
      if (!body || !TOKEN.test(body.challenge)) return refused();
      const email = await config.verify(body.idToken, settings);
      if (!email) return refused();
      return json(200, { code: await stub.createAppCode(email, body.challenge) });
    }
    if (path === "/gate/app/session" && method === "POST") {
      if (!(await stub.signInAllowed(ip))) return limited();
      const body = await readBody(request, "code", "verifier");
      if (!body || !TOKEN.test(body.code) || !TOKEN.test(body.verifier)) return refused();
      const owner = await stub.redeemAppCode(body.code, body.verifier);
      if (!owner) return refused();
      const fresh = await stub.create(owner.email, hash, owner.parent);
      return fresh ? welcome(fresh) : refused();
    }

    // An app shows a code from the website, then waits until that browser approves it. Web pages
    // always send sec-fetch-site and the apps never do.
    const finish = path === "/gate/app/connect/finish";
    if ((finish || path === "/gate/app/connect") && method === "POST") {
      if (site !== null) return refused();
      if (!(await stub.connectAllowed(ip))) return limited();
      if (finish) {
        const body = await readBody(request, "code", "verifier");
        if (!body || !TOKEN.test(body.code) || !TOKEN.test(body.verifier)) return refused();
        const fresh = await stub.finishConnect(body.code, body.verifier, hash);
        if (!fresh) return refused();
        return fresh === "waiting" ? empty(202) : welcome(fresh);
      }
      const body = await readBody(request, "code", "challenge", "name");
      if (!body || !TOKEN.test(body.code) || !TOKEN.test(body.challenge)) return refused();
      const number = await stub.claimConnectCode(body.code, body.challenge, body.name);
      return number === null ? refused() : json(200, { number });
    }

    const active = path === "/gate/active" && method === "POST";
    const session = await stub.use(hash, ip, isGate || isEnv, active);
    if (session.state === "limited") return limited();

    if (path === "/gate/signout" && method === "POST") {
      if (hash && session.state === "ok") await stub.end(hash);
      return empty(204, { "set-cookie": cookie("", 0) });
    }

    if ((path === APP_SIGN_IN || path === CONNECT) && read && !upgrade)
      return signInPage(env, request, settings);

    if (session.state !== "ok") {
      if (!read || upgrade || isGate || isEnv) return signedOut(session.removed);
      if (SIGN_IN_FILES.has(path))
        return withHeaders(await asset(env, request, path), NO_CONTENT_CSP, path);
      // The Mac app reads this header, to show its own Connect screen instead of this page.
      return path === "/" || isPage(request)
        ? signInPage(env, request, settings, { "x-meshrouter-signin": "1" })
        : signedOut(session.removed);
    }

    // From here on a request has only these, never the whole list.
    const own = computersOf(settings, session.email);

    if (isGate) {
      if (path === "/gate/session" && method === "GET") {
        return json(200, {
          email: session.email,
          firebase: settings.firebase,
          createdAt: new Date(session.createdAt).toISOString(),
          expiresAt: new Date(session.expiresAt).toISOString(),
          // The idle limit may end it sooner. Reading this is not use, so it renews nothing.
          endsAt: new Date(session.endsAt).toISOString(),
        });
      }
      if (path === "/gate/voice" && method === "GET")
        return json(200, { available: Boolean(env[voiceName(settings)]) });
      if (active) return empty(204);
      if (path === "/gate/computers" && method === "GET") return computers(env, own, later);
      if (path === "/gate/saved" && hash) return savedCall(stub, request, hash);
      if ((path === "/gate/devices" || path.startsWith("/gate/devices/")) && hash) {
        if (session.kind !== "website") return json(403, { error: "website_only" });
        return deviceCall(stub, request, `${method} ${path}`, hash, settings);
      }
      // The phone, signed in, vouches for its own watch: same exchange, no second Google sign-in.
      if (path === "/gate/app/watch" && method === "POST" && hash) {
        if (session.kind === "watch") return refused();
        if (!(await stub.signInAllowed(ip))) return limited();
        const body = await readBody(request, "challenge");
        if (!body || !TOKEN.test(body.challenge)) return refused();
        return json(200, { code: await stub.createAppCode(session.email, body.challenge, hash) });
      }
      if (path === "/gate/transcribe" && method === "POST" && hash) {
        const voiceKey = env[voiceName(settings)];
        if (!voiceKey) return json(503, { error: "voice_unavailable" });
        if (!(await stub.voiceAllowed(hash))) return json(429, { error: "slow_down" });
        return transcribe(request, voiceKey);
      }
      if (path.startsWith("/gate/watch/") && hash) {
        const input: WatchInput | null = read
          ? Object.fromEntries(url.searchParams)
          : await readBody(request, "computer");
        if (!input) return json(400, { error: "bad_request" });
        const action = `${read ? "GET" : method} ${path.slice("/gate/watch/".length)}`;
        const reply = await stub.watch(hash, action, input);
        return json(reply.status, reply.body);
      }
      if (path === "/gate/signout-all" && method === "POST" && hash) {
        await stub.endAll(hash);
        return empty(204, { "set-cookie": cookie("", 0) });
      }
      return notFound();
    }

    if (isEnv) {
      const to = target(path, url.search, own);
      if (!to.ok) return json(to.status, { error: to.error });
      if (!upgrade) return proxy(config, env, request, to);
      if (method !== "GET" || !hash) return json(400, { error: "bad_request" });
      // The object replaces these; only what it needs to reach the computer goes in.
      const headers = new Headers(request.headers);
      headers.delete("cookie");
      headers.set("x-gate-session", hash);
      return stub.fetch(`https://gate.internal/${to.computer.id}${to.path}`, { headers });
    }

    if (!read || upgrade) return json(405, { error: "method_not_allowed" });
    if (SIGN_IN_FILES.has(path))
      return withHeaders(await asset(env, request, path), NO_CONTENT_CSP, path);
    return appFile(env, request, path, origin);
  }

  const handler = {
    async fetch(request: Request, env: E, ctx: ExecutionContext): Promise<Response> {
      try {
        const settings = settingsOf(env);
        if (!settings) {
          const page = (request.method === "GET" || request.method === "HEAD") &&
            (new URL(request.url).pathname === "/" || isPage(request));
          if (!page) return json(503, { error: "not_configured" });
          const headers = secure(new Headers({ "content-type": "text/html; charset=utf-8" }), {
            csp: NO_CONTENT_CSP,
          });
          return new Response(request.method === "HEAD" ? null :
            '<!doctype html><html lang="en"><meta charset="utf-8"><title>MeshRouter unavailable</title><h1>MeshRouter is not configured</h1><p>Ask the site owner to finish setting up the gate.</p></html>',
          { status: 503, headers });
        }
        return await route(request, env, settings, (work) => ctx.waitUntil(work));
      } catch (error) {
        // Name only: a message can carry request details.
        console.error("gate_error", error instanceof Error ? error.name : "unknown");
        return json(503, { error: "unavailable" });
      }
    },
  };

  return { Gate, handler };
}
