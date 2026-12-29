const BASE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-robots-tag": "noindex, nofollow",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy":
    "camera=(), geolocation=(), microphone=(self), clipboard-read=(self), clipboard-write=(self)",
  "cross-origin-opener-policy": "same-origin-allow-popups",
};

export const NO_CONTENT_CSP = "default-src 'none'; frame-ancestors 'none'";

/** Agent-written documents under /env/ run in an opaque origin, whatever the computer said. */
export const COMPUTER_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors 'self'";

export function appCsp(origin: string, scriptHashes: string[], extraConnect = ""): string {
  const scripts = scriptHashes.map((hash) => `'sha256-${hash}'`).join(" ");
  const socket = origin.replace(/^http/, "ws");
  return [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval' ${scripts}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    `connect-src 'self' ${socket} data: blob: https://firestore.googleapis.com https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://open-vsx.org ${extraConnect}`.trim(),
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    // The preview browser shows a computer's PDF in an <embed>.
    "object-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function signInCsp(authDomain: string, extraConnect = ""): string {
  const frames = [`https://${authDomain}`, extraConnect].join(" ").trim();
  return [
    "default-src 'none'",
    "script-src 'self' https://apis.google.com",
    "style-src 'self'",
    "img-src data:",
    "font-src 'self'",
    `connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com ${extraConnect}`.trim(),
    `frame-src ${frames}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function secure(
  headers: Headers,
  { csp, frame = "DENY", cache = "no-store" }: { csp?: string; frame?: string; cache?: string },
): Headers {
  for (const [name, value] of Object.entries(BASE_HEADERS)) headers.set(name, value);
  if (csp) headers.set("content-security-policy", csp);
  headers.set("x-frame-options", frame);
  // Cloudflare adds its analytics script to pages unless they say no-transform.
  const page = headers.get("content-type")?.toLowerCase().startsWith("text/html");
  headers.set("cache-control", page ? `${cache}, no-transform` : cache);
  return headers;
}

/** What the limits count by. One line or server has a whole IPv6 /64, so that is one address. */
export function addressOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [start = "", end] = ip.split("::");
  const first = start.split(":").filter(Boolean);
  const last = end?.split(":").filter(Boolean) ?? [];
  while (end !== undefined && first.length + last.length < 8) first.push("0");
  return [...first, ...last].slice(0, 4).join(":");
}

/** All of a body, or null once it is larger than `max`. */
export async function readUpTo(body: ReadableStream | null, max: number): Promise<Blob | null> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Blob(parts);
}

/** A computer's JSON. Throws once it is larger than `max`, counted as unpacked. */
export async function jsonUpTo(response: Response, max: number): Promise<unknown> {
  const body = await readUpTo(response.body, max);
  if (!body) throw new Error("The answer is too large");
  return JSON.parse(await body.text());
}

export function json(status: number, body: unknown, extra?: Record<string, string>): Response {
  const headers = secure(new Headers(extra), { csp: NO_CONTENT_CSP });
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

export function empty(status: number, extra?: Record<string, string>): Response {
  return new Response(null, {
    status,
    headers: secure(new Headers(extra), { csp: NO_CONTENT_CSP }),
  });
}
