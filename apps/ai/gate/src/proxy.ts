import { type Env, type GateConfig, LIMITS, settingsOf } from "./config.ts";
import { tokenName, type Computer } from "./settings.ts";
import { COMPUTER_CSP, json, secure } from "./http.ts";

/**
 * T3 server paths the browser may not reach: the gate replaces its sign-in, and the rest create
 * credentials or are meant for outsiders. See README.md before changing.
 */
export const BLOCKED_PATHS = [
  "/oauth",
  "/mcp",
  "/api/auth/browser-session",
  "/api/auth/pairing-token",
  "/api/auth/connect-devices/approve",
  "/api/peer-link",
  "/api/t3-connect",
  "/api/connect/link-proof",
  "/api/connect/relay-config",
  "/api/guest",
  "/api/links",
  "/api/hooks",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
];

export type Target =
  | { ok: true; id: string; path: string }
  | { ok: false; status: number; error: string };

/** Splits /env/<id>/rest and refuses anything that could mean another path to the computer. */
export function target(pathname: string, search: string, computers: readonly Computer[]): Target {
  const match = /^\/env\/([^/]*)(\/.*)?$/.exec(pathname);
  const id = computers.find((known) => known.id === match?.[1])?.id;
  if (!id) return { ok: false, status: 404, error: "unknown_computer" };
  const rest = match?.[2] ?? "/";
  const bad = { ok: false, status: 400, error: "bad_path" } as const;
  if (/%2f|%5c|%00|\/\/|\\/i.test(rest)) return bad;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return bad;
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (/[\u0000-\u001f\\]/.test(decoded)) return bad;
  if (decoded.split("/").some((segment) => segment === "." || segment === "..")) return bad;
  // The T3 router ignores letter case and a trailing slash, and ";" may end a path.
  const lower = decoded.toLowerCase();
  const forms = [lower, lower.split(";", 1)[0] ?? ""].map((form) => form.replace(/\/+$/, ""));
  if (BLOCKED_PATHS.some((p) => forms.some((form) => form === p || form.startsWith(`${p}/`))))
    return { ok: false, status: 403, error: "blocked" };
  return { ok: true, id, path: rest + search };
}

const DROPPED_REQUEST =
  /^(cookie|authorization|proxy-authorization|dpop|origin|referer|host|forwarded|x-real-ip|true-client-ip|cdn-loop|connection|keep-alive|upgrade|te|accept-encoding|sec-websocket-(key|version|extensions|accept)|cf-.*|x-forwarded-.*|x-gate-.*)$/;

const DROPPED_RESPONSE =
  /^(x-meshrouter-signin|set-cookie|set-cookie2|server|x-powered-by|clear-site-data|strict-transport-security|service-worker-allowed|refresh|link|alt-svc|report-to|reporting-endpoints|nel|connection|keep-alive|transfer-encoding|access-control-.*)$/;

export function requestHeaders(incoming: Headers, token: string): Headers {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (!DROPPED_REQUEST.test(name)) headers.append(name, value);
  }
  headers.set("authorization", `Bearer ${token}`);
  headers.set("accept-encoding", "identity");
  return headers;
}

export function computer<E extends Env>(config: GateConfig<E>, env: E, id: string) {
  const entry = settingsOf(env)?.computers.find((computer) => computer.id === id);
  if (!entry) return null;
  const token = env[tokenName(entry)];
  const send = config.computer(env, id);
  return token && send ? { token, send } : null;
}

/** Gives up when no reply has started within `ms`. A reply that has started may take any time. */
export async function startsWithin(
  ms: number,
  send: (signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    return await send(stop.signal);
  } finally {
    clearTimeout(timer);
  }
}

export const offline = () => json(503, { error: "computer_offline" });

export async function proxy<E extends Env>(
  config: GateConfig<E>,
  env: E,
  request: Request,
  { id, path }: { id: string; path: string },
): Promise<Response> {
  const upstream = computer(config, env, id);
  if (!upstream) return offline();
  const init: RequestInit = {
    method: request.method,
    headers: requestHeaders(request.headers, upstream.token),
    body: request.body,
    redirect: "manual",
  };
  const read = request.method === "GET" || request.method === "HEAD";
  let response: Response;
  try {
    response = read
      ? await startsWithin(LIMITS.readMs, (signal) => upstream.send(path, { ...init, signal }))
      : await upstream.send(path, init);
  } catch {
    return offline();
  }

  const headers = new Headers();
  for (const [name, value] of response.headers) {
    if (!DROPPED_RESPONSE.test(name)) headers.append(name, value);
  }
  const location = headers.get("location");
  if (location !== null) {
    const rewritten = rewriteLocation(location, id, path);
    if (rewritten === null) {
      await response.body?.cancel();
      return json(502, { error: "redirect_refused" });
    }
    headers.set("location", rewritten);
  }
  const theirs = headers.get("content-security-policy");
  secure(headers, { frame: "SAMEORIGIN" });
  // A second policy only ever narrows the computer's own. PDF viewers refuse sandboxed pages,
  // and a reply typed as PDF with nosniff cannot run as a document.
  const type = headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (type === "application/pdf") {
    // Browsers believe the last type in "application/pdf; a=b, text/html", so only this one goes on.
    headers.set("content-type", "application/pdf");
  } else {
    headers.set("content-security-policy", theirs ? `${theirs}, ${COMPUTER_CSP}` : COMPUTER_CSP);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
    ...(headers.has("content-encoding") ? { encodeBody: "manual" as const } : {}),
  });
}

/** A redirect within the same computer keeps the /env/<id> prefix; any other is refused. */
export function rewriteLocation(location: string, id: string, path: string): string | null {
  const base = new URL(`http://computer.invalid${path}`);
  let next: URL;
  try {
    next = new URL(location, base);
  } catch {
    return null;
  }
  if (next.origin !== base.origin || next.username || next.password) return null;
  return `/env/${id}${next.pathname}${next.search}${next.hash}`;
}
