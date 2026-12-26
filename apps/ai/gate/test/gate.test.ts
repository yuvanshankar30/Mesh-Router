import { writeFile } from "node:fs/promises";
import path from "node:path";
import { generateKeyPair, SignJWT, UnsecuredJWT } from "jose";
import type { Miniflare, RequestInit } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildAssets, inlineScriptHashes } from "../scripts/build-assets.mjs";
import {
  claims,
  fixtureAssets,
  heard,
  INLINE,
  idToken,
  ORIGIN,
  OWNER,
  SETTINGS,
  publicJwk,
  startGate,
} from "./harness.ts";

let assets: Awaited<ReturnType<typeof fixtureAssets>>;
let mf: Miniflare;

beforeAll(async () => {
  assets = await fixtureAssets();
  mf = await startGate({ assetsDir: assets.out });
});
afterAll(async () => mf?.dispose());
beforeEach(async () => {
  await control("reset");
});

const get = (url: string, init?: RequestInit) =>
  mf.dispatchFetch(url.startsWith("http") ? url : ORIGIN + url, { redirect: "manual", ...init });

async function control(action: string, value: string | number = "") {
  await (await get(`/__test/${action}?value=${value}`)).text();
}

const signIn = async (token: string, headers: Record<string, string> = {}) =>
  get("/gate/signin", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: JSON.stringify({ idToken: token }),
  });

async function session(): Promise<string> {
  await control("reset");
  const response = await signIn(await idToken());
  expect(response.status).toBe(204);
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}

const post = (url: string, cookie: string, extra: Record<string, string> = {}) =>
  get(url, { method: "POST", headers: { cookie, origin: ORIGIN, ...extra } });

async function open(cookie: string, url = "/env/pc/ws", headers: Record<string, string> = {}) {
  const response = await get(url, {
    headers: { upgrade: "websocket", origin: ORIGIN, cookie, ...headers },
  });
  const socket = response.webSocket;
  if (!socket) return { response, socket: null as never, messages: [], closed: null as never };
  const messages: (string | ArrayBuffer)[] = [];
  socket.addEventListener("message", (event) => messages.push(event.data as string));
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.addEventListener("close", (event) => resolve(event)),
  );
  socket.accept();
  return { response, socket, messages, closed };
}

const pkce = async () => {
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
  const verifier = b64(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: b64(new Uint8Array(digest)) };
};
const appPost = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  get(path, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("phone app sign-in", () => {
  const code = async (challenge: string) => {
    const response = await appPost("/gate/app/code", { idToken: await idToken(), challenge });
    expect(response.status).toBe(200);
    expect(response.headers.has("set-cookie")).toBe(false);
    return ((await response.json()) as { code: string }).code;
  };
  const refused = async (response: Awaited<ReturnType<typeof get>>) => {
    expect([response.status, await response.text()]).toEqual([403, '{"error":"refused"}']);
    expect(response.headers.has("set-cookie")).toBe(false);
  };

  it("serves its own page, signed in or not", async () => {
    const cookie = await session();
    for (const headers of [{}, { cookie }]) {
      const response = await get("/signin/app?challenge=x", { headers });
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("Sign in with Google");
      expect(html).not.toContain("PRIVATE-APP");
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }
  });

  it("swaps a code and its secret for one working session, once", async () => {
    const { verifier, challenge } = await pkce();
    const body = { code: await code(challenge), verifier };
    const response = await appPost("/gate/app/session", body);
    expect(response.status).toBe(204);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^__Host-mr_session=[A-Za-z0-9_-]{43}; .*HttpOnly.*Secure$/);
    const own = await get("/gate/session", { headers: { cookie: cookie.split(";")[0] ?? "" } });
    expect(((await own.json()) as { email: string }).email).toBe(OWNER);
    await refused(await appPost("/gate/app/session", body));
  });

  it("refuses a wrong secret and uses up the code", async () => {
    const { verifier, challenge } = await pkce();
    const stolen = await code(challenge);
    await refused(
      await appPost("/gate/app/session", { code: stolen, verifier: (await pkce()).verifier }),
    );
    await refused(await appPost("/gate/app/session", { code: stolen, verifier }));
  });

  it("refuses a code after a minute and after signing out everywhere", async () => {
    const { verifier, challenge } = await pkce();
    const late = await code(challenge);
    await control("age-codes", 60_000);
    await refused(await appPost("/gate/app/session", { code: late, verifier }));
    const cookie = await session();
    const dropped = await code(challenge);
    expect((await post("/gate/signout-all", cookie)).status).toBe(204);
    await refused(await appPost("/gate/app/session", { code: dropped, verifier }));
  });

  it("refuses other accounts, malformed input and other origins", async () => {
    const { verifier, challenge } = await pkce();
    const other = await idToken({ email: "other@example.net" });
    await refused(await appPost("/gate/app/code", { idToken: other, challenge }));
    await refused(await appPost("/gate/app/code", { idToken: "x", challenge }));
    await refused(await appPost("/gate/app/code", { idToken: await idToken() }));
    await refused(
      await appPost("/gate/app/code", { idToken: await idToken(), challenge: "short" }),
    );
    await control("reset");
    await refused(await appPost("/gate/app/session", { code: "x", verifier }));
    await refused(await appPost("/gate/app/session", { code: verifier }));
    await refused(await appPost("/gate/app/session", { code: challenge, verifier }));
    for (const origin of ["https://evil.example", "null"]) {
      await refused(
        await appPost("/gate/app/code", { idToken: await idToken(), challenge }, { origin }),
      );
      await refused(await appPost("/gate/app/session", { code: challenge, verifier }, { origin }));
    }
  });

  it("counts against the sign-in limit", async () => {
    const { verifier } = await pkce();
    const statuses = [];
    for (let i = 0; i < 11; i++)
      statuses.push((await appPost("/gate/app/session", { code: verifier, verifier })).status);
    expect(statuses).toEqual([...Array(10).fill(403), 429]);
  });
});

describe("sign-in", () => {
  it("accepts both allowed accounts and sets a locked-down cookie", async () => {
    for (const email of [OWNER, "OWNER.TWO@EXAMPLE.NET"]) {
      const response = await signIn(await idToken({ email }));
      expect(response.status).toBe(204);
      const cookie = response.headers.get("set-cookie") ?? "";
      expect(cookie).toMatch(
        /^__Host-mr_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=86400; Secure$/,
      );
    }
  });

  it("refuses every forgery with the same answer", async () => {
    const now = Math.floor(Date.now() / 1000);
    const other = await generateKeyPair("RS256");
    const hmac = await new SignJWT(claims())
      .setProtectedHeader({ alg: "HS256", kid: "test" })
      .sign(new TextEncoder().encode(JSON.stringify(publicJwk)));
    const forgeries: Record<string, string> = {
      none: new UnsecuredJWT(claims()).encode(),
      hs256: hmac,
      otherKey: await idToken({}, other.privateKey),
      issuer: await idToken({ iss: "https://securetoken.google.com/other" }),
      audience: await idToken({ aud: "other" }),
      audienceList: await idToken({ aud: ["kite", "other"] }),
      expired: await idToken({ exp: now - 1 }),
      noExpiry: await idToken({ exp: undefined }),
      noIat: await idToken({ iat: undefined }),
      futureIat: await idToken({ iat: now + 600 }),
      staleSignIn: await idToken({ auth_time: now - 301 }),
      futureSignIn: await idToken({ auth_time: now + 600 }),
      noSubject: await idToken({ sub: "" }),
      unverified: await idToken({ email_verified: false }),
      stringVerified: await idToken({ email_verified: "true" }),
      password: await idToken({ firebase: { sign_in_provider: "password" } }),
      noProvider: await idToken({ firebase: undefined }),
      thirdProfile: await idToken({ email: "other@example.net" }),
      suffix: await idToken({ email: "owner@kite.example.evil.com" }),
      dots: await idToken({ email: "ownertwo@example.net" }),
      plus: await idToken({ email: "owner.two+a@example.net" }),
      kelvin: await idToken({ email: "owner@\u212Aite.example" }),
      spaced: await idToken({ email: ` ${OWNER}` }),
      noEmail: await idToken({ email: undefined }),
      garbage: "not-a-token",
    };
    for (const [name, token] of Object.entries(forgeries)) {
      await control("reset");
      const response = await signIn(token);
      expect([name, response.status, await response.text()]).toEqual([
        name,
        403,
        '{"error":"refused"}',
      ]);
      expect(response.headers.has("set-cookie")).toBe(false);
    }
    for (const body of ["", "{", "null", '{"idToken":1}', `{"idToken":"${"a".repeat(9000)}"}`]) {
      await control("reset");
      const response = await get("/gate/signin", {
        method: "POST",
        headers: { origin: ORIGIN },
        body,
      });
      expect([response.status, await response.text()]).toEqual([403, '{"error":"refused"}']);
    }
  });

  it("rotates the session and reports it", async () => {
    const first = await session();
    const response = await signIn(await idToken(), { cookie: first });
    const second = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(second).not.toBe(first);
    expect((await get("/gate/session", { headers: { cookie: first } })).status).toBe(401);
    const info = (await (
      await get("/gate/session", { headers: { cookie: second } })
    ).json()) as Record<string, unknown>;
    expect(info).toMatchObject({
      email: OWNER,
      firebase: { apiKey: "public-key", authDomain: "kite.example", projectId: "kite" },
    });
    expect(Date.parse(info.expiresAt as string) - Date.now()).toBeGreaterThan(23 * 3600_000);
  });

  it("limits attempts per address and overall", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++)
      statuses.push((await signIn("x", { "cf-connecting-ip": "203.0.113.1" })).status);
    expect(statuses).toEqual([...Array(10).fill(403), 429]);
    for (let i = 0; i < 20; i++)
      expect((await signIn("x", { "cf-connecting-ip": `203.0.113.${10 + i}` })).status).toBe(403);
    expect((await signIn(await idToken(), { "cf-connecting-ip": "203.0.113.200" })).status).toBe(
      429,
    );
  });
});

describe("sessions", () => {
  it("refuses tampered, foreign and renamed cookies", async () => {
    const cookie = await session();
    const value = cookie.split("=")[1] as string;
    for (const bad of [
      `__Host-mr_session=${value.slice(0, -1)}${value.endsWith("A") ? "B" : "A"}`,
      `mr_session=${value}`,
      `__Host-mr_session=${value}x`,
      "__Host-mr_session=",
    ])
      expect((await get("/gate/session", { headers: { cookie: bad } })).status).toBe(401);
  });

  it("checks the allowlist on every use", async () => {
    const cookie = await session();
    await control("rename", "stranger@example.com");
    expect((await get("/gate/session", { headers: { cookie } })).status).toBe(401);
  });

  it("ends after 8 idle hours and after 24 hours", async () => {
    for (const ms of [8 * 3600_000, 24 * 3600_000]) {
      const cookie = await session();
      await control("age", ms);
      expect((await get("/gate/session", { headers: { cookie } })).status).toBe(401);
    }
    const cookie = await session();
    await control("age", 7 * 3600_000);
    expect((await get("/gate/session", { headers: { cookie } })).status).toBe(200);
  });

  it("sign-out ends this session and closes its sockets only", async () => {
    const [one, two] = [await session(), await session()];
    const [a, b] = [await open(one), await open(two)];
    const response = await post("/gate/signout", one);
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await a.closed).toMatchObject({ code: 4401, reason: "signed_out" });
    expect((await get("/gate/session", { headers: { cookie: one } })).status).toBe(401);
    b.socket.send("still here");
    await until(() => b.messages.includes("still here"));
    b.socket.close(1000);
  });

  it("sign-out-everywhere closes every socket", async () => {
    const [one, two] = [await session(), await session()];
    const [a, b] = [await open(one), await open(two)];
    expect((await post("/gate/signout-all", one)).status).toBe(204);
    expect((await a.closed).code).toBe(4401);
    expect((await b.closed).code).toBe(4401);
    expect((await get("/gate/session", { headers: { cookie: two } })).status).toBe(401);
    expect((await post("/gate/signout-all", two)).status).toBe(401);
  });

  it("closes a live socket when the session expires, and keepalives do not extend it", async () => {
    const cookie = await session();
    const live = await open(cookie);
    await control("age", 8 * 3600_000 - 2000);
    await control("rearm");
    live.socket.send('{"_tag":"Ping"}');
    expect((await live.closed).code).toBe(4401);
  });

  it("does not count an open tab's own requests as use, only the page's report of input", async () => {
    const cookie = await session();
    const live = await open(cookie);
    await control("age", 8 * 3600_000 - 2000);
    await control("rearm");
    live.socket.send('{"_tag":"Request"}');
    expect((await get("/gate/computers", { headers: { cookie } })).status).toBe(200);
    expect((await live.closed).code).toBe(4401);

    const used = await session();
    await control("age", 8 * 3600_000 - 2000);
    expect((await post("/gate/active", used)).status).toBe(204);
    await sleep(3500);
    expect((await get("/gate/session", { headers: { cookie: used } })).status).toBe(200);
    expect((await post("/gate/active", "")).status).toBe(401);
  });
});

describe("relay", () => {
  it("forwards text and binary in order with only the computer's token", async () => {
    const cookie = await session();
    const live = await open(cookie, "/env/pc/ws?wsTicket=t", {
      authorization: "Bearer browser",
      dpop: "proof",
      "x-forwarded-for": "1.2.3.4",
    });
    expect(live.response.status).toBe(101);
    live.socket.send("headers");
    live.socket.send("one");
    live.socket.send(new Uint8Array([1, 2, 3]));
    live.socket.send("two");
    await until(() => live.messages.length === 4);
    const seen = JSON.parse(live.messages[0] as string);
    expect(seen.path).toBe("/ws?wsTicket=t");
    expect(seen.headers.authorization).toBe("Bearer token-pc");
    for (const name of [
      "cookie",
      "origin",
      "dpop",
      "x-forwarded-for",
      "x-gate-session",
      "cf-connecting-ip",
    ])
      expect(seen.headers[name]).toBeUndefined();
    expect(live.messages[1]).toBe("one");
    expect([...new Uint8Array(live.messages[2] as ArrayBuffer)]).toEqual([1, 2, 3]);
    expect(live.messages[3]).toBe("two");
    live.socket.close(4002, "done");
    let codes: number[] = [];
    for (let i = 0; i < 100 && !codes.includes(4002); i++) {
      codes = (await (await get("/env/pc/closes", { headers: { cookie } })).json()) as number[];
      await sleep(25);
    }
    expect(codes).toContain(4002);
  });

  it("forwards a close from the computer", async () => {
    const live = await open(await session());
    live.socket.send("close-me");
    expect(await live.closed).toMatchObject({ code: 4001, reason: "bye" });
  });

  it("fails plainly when the computer refuses or is offline", async () => {
    const cookie = await session();
    const refusedUpgrade = await open(cookie, "/env/pc/ws/refuse");
    expect(refusedUpgrade.response.status).toBe(502);
    expect(await refusedUpgrade.response.text()).toBe('{"error":"computer_refused"}');
    expect((await open(cookie, "/env/mac/ws")).response.status).toBe(503);
  });

  it("bounds the number of sockets", async () => {
    const cookie = await session();
    const held = [];
    for (let i = 0; i < 32; i++) held.push(await open(cookie));
    expect((await open(cookie)).response.status).toBe(503);
    for (const live of held) live.socket.close(1000);
  });

  it("requires the exact origin and a session to upgrade", async () => {
    const cookie = await session();
    for (const origin of [
      "https://evil.example",
      "http://ai.kite.example",
      "null",
      `${ORIGIN}.evil.com`,
    ])
      expect((await open(cookie, "/env/pc/ws", { origin })).response.status).toBe(403);
    expect((await get("/env/pc/ws", { headers: { upgrade: "websocket", cookie } })).status).toBe(
      403,
    );
    expect(
      (await open(cookie, "/env/pc/ws", { "sec-fetch-site": "same-site" })).response.status,
    ).toBe(403);
    expect((await open("", "/env/pc/ws")).response.status).toBe(401);
    expect((await open("", "/ws")).response.status).toBe(401);
  });
});

describe("origin and host", () => {
  it("requires the exact origin on anything but reads", async () => {
    const cookie = await session();
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
      for (const origin of [undefined, "https://evil.example", "null"]) {
        const headers: Record<string, string> = origin ? { cookie, origin } : { cookie };
        for (const url of ["/env/pc/api/x", "/gate/signout-all", "/"])
          expect((await get(url, { method, headers })).status).toBe(403);
      }
    expect((await get("/gate/session", { headers: { cookie } })).status).toBe(200);
  });

  it("refuses cross-site reads of /gate and /env but lets the user open an asset", async () => {
    const cookie = await session();
    for (const site of ["cross-site", "same-site", "none"])
      for (const url of ["/gate/session", "/env/pc/echo"])
        expect((await get(url, { headers: { cookie, "sec-fetch-site": site } })).status).toBe(403);
    expect(
      (await get("/env/pc/echo", { headers: { cookie, "sec-fetch-site": "same-origin" } })).status,
    ).toBe(200);
  });

  it("answers only its own host", async () => {
    const cookie = await session();
    for (const host of [
      "https://evil.example",
      "http://evil.example",
      "https://kite-gate.example.workers.dev",
    ]) {
      const response = await get(`${host}/`, { headers: { cookie, accept: "text/html" } });
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("PRIVATE");
    }
  });

  it("sends plain http to https and nothing else", async () => {
    const cookie = await session();
    const response = await get("http://ai.kite.example/a?b=1", {
      headers: { cookie, accept: "text/html" },
      redirect: "manual",
    });
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/a?b=1`);
    expect(await response.text()).toBe("");
    const post = await get("http://ai.kite.example/gate/signout-all", {
      method: "POST",
      headers: { cookie, origin: ORIGIN },
      redirect: "manual",
    });
    expect(post.status).toBe(404);
    expect((await get("/gate/session", { headers: { cookie } })).status).toBe(200);
  });
});

describe("proxy", () => {
  it("strips the browser's credentials and adds the computer's", async () => {
    const cookie = await session();
    const response = await get("/env/pc/api/thing?a=1", {
      method: "POST",
      body: "payload",
      headers: {
        cookie,
        origin: ORIGIN,
        referer: `${ORIGIN}/x`,
        authorization: "Bearer browser",
        dpop: "proof",
        forwarded: "for=1.2.3.4",
        "x-forwarded-proto": "http",
        "x-real-ip": "1.2.3.4",
        "cf-access-jwt-assertion": "x",
        "x-gate-session": "x",
        "x-keep": "kept",
      },
    });
    const seen = (await response.json()) as {
      headers: Record<string, string>;
      path: string;
      body: string;
      method: string;
    };
    expect(seen).toMatchObject({ method: "POST", path: "/api/thing?a=1", body: "payload" });
    expect(seen.headers.authorization).toBe("Bearer token-pc");
    expect(seen.headers["x-keep"]).toBe("kept");
    for (const name of [
      "cookie",
      "origin",
      "referer",
      "dpop",
      "forwarded",
      "x-forwarded-proto",
      "x-real-ip",
      "cf-access-jwt-assertion",
      "x-gate-session",
    ])
      expect([name, seen.headers[name]]).toEqual([name, undefined]);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("strips cookies, server, CORS and other powerful reply headers", async () => {
    const response = await get("/env/pc/noisy", { headers: { cookie: await session() } });
    expect(await response.text()).toBe("ok");
    for (const name of [
      "set-cookie",
      "server",
      "access-control-allow-origin",
      "access-control-allow-credentials",
      "clear-site-data",
      "refresh",
      "link",
      "service-worker-allowed",
    ])
      expect([name, response.headers.get(name)]).toEqual([name, null]);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("sandboxes documents without allow-same-origin", async () => {
    const cookie = await session();
    for (const file of ["page.html", "bare.html", "image.svg", "feed.xml", "echo"]) {
      const response = await get(`/env/pc/${file}`, { headers: { cookie } });
      const policies = (response.headers.get("content-security-policy") ?? "").split(",");
      // Policies intersect, so ours alone guarantees an opaque origin.
      expect(policies.at(-1)?.trim()).toBe(
        "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors 'self'",
      );
      expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      await response.body?.cancel();
    }
    const pdf = await get("/env/pc/file.pdf", { headers: { cookie } });
    expect(pdf.headers.get("content-security-policy")).toBeNull();
  });

  it("keeps redirects on the computer and refuses others", async () => {
    const cookie = await session();
    const to = (target: string) =>
      get(`/env/pc/redirect?to=${encodeURIComponent(target)}`, { headers: { cookie } });
    expect((await to("/next?x=1")).headers.get("location")).toBe("/env/pc/next?x=1");
    expect((await to("../../../up")).headers.get("location")).toBe("/env/pc/up");
    for (const bad of [
      "https://evil.example/",
      "//evil.example/",
      "http://u:p@computer.invalid/",
    ]) {
      const response = await to(bad);
      expect(response.status).toBe(502);
      expect(response.headers.has("location")).toBe(false);
    }
  });

  it("knows only its computers and refuses path tricks", async () => {
    const cookie = await session();
    const status = async (url: string) => (await get(url, { headers: { cookie } })).status;
    for (const url of [
      "/env/other/x",
      "/env/PC/x",
      "/env/",
      "/env",
      "/env/pc.evil/x",
      "/env/pc/../../env/nope/x",
      "/env/pc/%2e%2e/x",
    ])
      expect([url, await status(url)]).toEqual([url, 404]);
    for (const url of [
      "/env/pc//evil.example/x",
      "/env/pc/a%2f..%2fb",
      "/env/pc/a%2Fb",
      "/env/pc/a%5cb",
      "/env/pc/a%00",
      "/env/pc/%ff",
      "/env/pc/a//b",
    ])
      expect([url, await status(url)]).toEqual([url, 400]);
  });

  it("blocks sign-in, credential and outsider routes", async () => {
    const cookie = await session();
    for (const blocked of [
      "oauth/token",
      "oauth/mcp/register",
      "mcp",
      "mcp/up/x",
      "MCP",
      "%6dcp",
      "mcp/",
      "mcp;x",
      "api/auth/browser-session",
      "api/auth/Browser-Session/",
      "api/auth/pairing-token",
      "api/auth/connect-devices/approve",
      "api/peer-link/client-pairing",
      "api/t3-connect/mint-credential",
      "api/connect/link-proof",
      "api/connect/relay-config",
      "api/guest/redeem",
      "api/links/thread/stream",
      "api/hooks/a/b",
      ".well-known/oauth-authorization-server",
      ".well-known/oauth-protected-resource/mcp",
    ]) {
      const response = await post(`/env/pc/${blocked}`, cookie);
      expect([blocked, response.status]).toEqual([blocked, 403]);
      await response.body?.cancel();
    }
    for (const allowed of [
      "api/auth/websocket-ticket",
      "api/auth/websocket-ticket/voice",
      "api/auth/session",
      "mcpx",
      ".well-known/t3/environment",
    ]) {
      const response = await post(`/env/pc/${allowed}`, cookie);
      expect([allowed, response.status]).toEqual([allowed, 200]);
      await response.body?.cancel();
    }
  });

  it("reports computers and answers 503 for an offline one", async () => {
    const cookie = await session();
    expect(await (await get("/gate/computers", { headers: { cookie } })).json()).toEqual({
      computers: [
        { id: "pc", label: "pc", online: true },
        { id: "mac", label: "MacBook", online: false },
        { id: "lab-2", label: "Lab", online: true },
      ],
    });
    const response = await get("/env/mac/echo", { headers: { cookie } });
    expect([response.status, await response.text()]).toEqual([503, '{"error":"computer_offline"}']);
    // Each computer gets its own token, however many there are.
    const third = await get("/env/lab-2/echo", { headers: { cookie } });
    const seen = (await third.json()) as { headers: Record<string, string> };
    expect(seen.headers.authorization).toBe("Bearer token-lab");
  });
});

describe("signed out", () => {
  it("gets the sign-in page for pages and nothing else", async () => {
    for (const url of ["/", "/index.html", "/settings/general", "/assets/app-abc.js"]) {
      const response = await get(url, { headers: { accept: "text/html" } });
      const html = await response.text();
      expect([url, response.status]).toEqual([url, 200]);
      expect(html).toContain("Sign in with Google");
      expect(html).not.toContain("PRIVATE");
      expect(html).not.toMatch(/pc|T3 Code/);
      expect(html).toContain("&quot;projectId&quot;:&quot;kite&quot;");
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("frame-src https://kite.example");
      expect(csp).toContain("script-src 'self' https://apis.google.com;");
      expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
    }
    for (const url of ["/signin/signin.js", "/signin/signin.css", "/signin/inter.woff2"])
      expect((await get(url)).status).toBe(200);
    for (const url of [
      "/assets/app-abc.js",
      "/index.html",
      "/manifest.webmanifest",
      "/_gate/csp.json",
      "/signin/index.html",
      "/signin/other",
      "/gate/session",
      "/gate/computers",
      "/gate/nothing",
      "/env/pc/echo",
      "/env/pc/.well-known/t3/environment",
      "/env/nope/x",
    ]) {
      const response = await get(url);
      expect([url, response.status, await response.text()]).toEqual([
        url,
        401,
        '{"error":"signed_out"}',
      ]);
    }
    for (const url of ["/env/pc/api/x", "/gate/signout-all", "/assets/app-abc.js"])
      expect((await post(url, "")).status).toBe(401);
    expect((await post("/gate/signout", "")).status).toBe(204);
  });

  it("is rate limited on /gate and /env", async () => {
    const headers = { "cf-connecting-ip": "203.0.113.50" };
    for (let i = 0; i < 60; i++) await (await get("/gate/session", { headers })).text();
    expect((await get("/env/pc/echo", { headers })).status).toBe(429);
    const cookie = await session();
    expect((await get("/gate/session", { headers: { ...headers, cookie } })).status).toBe(200);
  });
});

describe("signed-in files", () => {
  it("serves the app with a strict policy and hashed inline scripts", async () => {
    const cookie = await session();
    for (const url of ["/", "/settings/general", "/index.html"]) {
      const response = await get(url, { headers: { cookie, accept: "text/html" } });
      expect(await response.text()).toContain('crossorigin="use-credentials"');
      const csp = response.headers.get("content-security-policy") ?? "";
      const scripts = /script-src ([^;]*)/.exec(csp)?.[1] ?? "";
      expect(scripts).toContain(`'sha256-${inlineScriptHashes(`<script>${INLINE}</script>`)[0]}'`);
      expect(scripts).not.toMatch(/unsafe-inline|'unsafe-eval'/);
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
      expect(response.headers.get("strict-transport-security")).toBeTruthy();
    }
    const hashed = await get("/assets/app-abc.js", { headers: { cookie } });
    expect(hashed.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    for (const url of ["/assets/missing.js", "/assets/app-abc.js.map", "/_gate/csp.json"])
      expect((await get(url, { headers: { cookie, accept: "text/html" } })).status).toBe(404);
    const epub = await get("/epub-preview.html", { headers: { cookie } });
    expect(epub.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    await epub.body?.cancel();
  });

  it("refuses an app build that would take the gate's paths", async () => {
    await writeFile(path.join(assets.app, "_headers"), "");
    await expect(
      buildAssets({ appDist: assets.app, out: path.join(assets.dir, "x") }),
    ).rejects.toThrow("reserves");
  });

  it("refuses a file over 25 MiB", async () => {
    const fresh = await fixtureAssets();
    await writeFile(path.join(fresh.app, "assets/big.bin"), Buffer.alloc(25 * 1024 * 1024 + 1));
    await expect(buildAssets({ appDist: fresh.app, out: fresh.out })).rejects.toThrow(
      "over 25 MiB",
    );
  });
});

describe("fail closed", () => {
  it.each([
    ["no Durable Object", { durable: false }],
    ["no settings", { bindings: {} }],
    ["no allowed emails", { bindings: { GATE_SETTINGS: { ...SETTINGS, allowedEmails: [] } } }],
    ["no Firebase settings", { bindings: { GATE_SETTINGS: { ...SETTINGS, firebase: {} } } }],
    ["settings that are not JSON", { bindings: { GATE_SETTINGS: "{" } }],
  ])("%s", async (_name, options) => {
    const broken = await startGate({ assetsDir: assets.out, ...options });
    try {
      const response = await broken.dispatchFetch(`${ORIGIN}/`, {
        headers: { accept: "text/html" },
      });
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("PRIVATE");
      const api = await broken.dispatchFetch(`${ORIGIN}/env/pc/echo`);
      expect([401, 503]).toContain(api.status);
      const signedIn = await broken.dispatchFetch(`${ORIGIN}/gate/signin`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ idToken: await idToken() }),
      });
      expect([signedIn.status, signedIn.headers.get("set-cookie")]).toEqual([503, null]);
    } finally {
      await broken.dispose();
    }
  });
});

describe("voice typing", () => {
  const say = (cookie: string, body: string | Uint8Array, headers: Record<string, string> = {}) =>
    get("/gate/transcribe", {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "audio/mp4", ...headers },
      body,
    });

  it("sends the recording to Groq with the key, which never comes back", async () => {
    const cookie = await session();
    heard.length = 0;
    const response = await say(cookie, "fix the login page", {
      "content-type": "audio/webm;codecs=opus",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "fix the login page" });
    expect(heard).toEqual([
      {
        key: "Bearer groq-key",
        cookie: null,
        form: { name: "speech.webm", model: "whisper-large-v3-turbo", format: "verbose_json" },
      },
    ]);
  });

  it("drops words Whisper invents for silence, and does not ask about an empty recording", async () => {
    const cookie = await session();
    expect(await (await say(cookie, "silence")).json()).toEqual({ text: "" });
    heard.length = 0;
    expect(await (await say(cookie, "")).json()).toEqual({ text: "" });
    expect(heard).toEqual([]);
  });

  it("refuses strangers, other sites, other formats and huge recordings", async () => {
    const cookie = await session();
    heard.length = 0;
    expect((await say("", "hi")).status).toBe(401);
    expect((await say(cookie, "hi", { origin: "https://evil.example" })).status).toBe(403);
    expect((await say(cookie, "hi", { "content-type": "text/html" })).status).toBe(415);
    expect((await say(cookie, new Uint8Array(16 * 1024 * 1024 + 1))).status).toBe(413);
    expect(heard).toEqual([]);
  });

  it.each([
    ["429", 429, "slow_down"],
    ["413", 413, "too_large"],
    ["401", 503, "voice_unavailable"],
    ["500", 502, "voice_failed"],
  ])("answers Groq's %s in its own words", async (theirs, status, error) => {
    const response = await say(await session(), theirs);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
  });

  it("stops after 30 recordings a minute", async () => {
    const cookie = await session();
    for (let i = 0; i < 30; i++) expect((await say(cookie, "")).status).toBe(200);
    expect((await say(cookie, "")).status).toBe(429);
  });

  it("is off without a key", async () => {
    const other = await startGate({
      assetsDir: assets.out,
      bindings: { GATE_SETTINGS: SETTINGS },
    });
    try {
      const signedIn = await other.dispatchFetch(`${ORIGIN}/gate/signin`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ idToken: await idToken() }),
      });
      const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
      const response = await other.dispatchFetch(`${ORIGIN}/gate/transcribe`, {
        method: "POST",
        headers: { cookie, origin: ORIGIN, "content-type": "audio/mp4" },
        body: "hi",
      });
      expect(response.status).toBe(503);
    } finally {
      await other.dispose();
    }
  });
});

describe("Apple Watch", () => {
  const ID = "0b9f2f3e-7a5c-4d0e-9b1a-1c2d3e4f5a6b";
  const watch = (cookie: string, path: string, body?: unknown) =>
    body === undefined
      ? get(`/gate/watch/${path}`, { headers: { cookie } })
      : appPost(`/gate/watch/${path}`, body, { cookie });
  const calls = async (cookie: string) =>
    (await (await get("/env/pc/calls", { headers: { cookie } })).json()) as {
      tag: string;
      payload: Record<string, unknown>;
      auth: string;
    }[];

  it("signs in through the phone, and its session ends when the phone's would", async () => {
    const phone = await session();
    await control("age", 23 * 60 * 60 * 1000);
    await post("/gate/active", phone);
    const { verifier, challenge } = await pkce();
    // Aged past its idle time, the phone's session no longer vouches for anything.
    expect((await appPost("/gate/app/watch", { challenge }, { cookie: phone })).status).toBe(401);

    const fresh = await session();
    await control("age", 7 * 60 * 60 * 1000);
    const given = await appPost("/gate/app/watch", { challenge }, { cookie: fresh });
    expect(given.status).toBe(200);
    const { code } = (await given.json()) as { code: string };
    const swapped = await appPost("/gate/app/session", { code, verifier });
    expect(swapped.status).toBe(204);
    const cookie = swapped.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).not.toBe(fresh);
    const ends = async (c: string) =>
      (
        (await (await get("/gate/session", { headers: { cookie: c } })).json()) as {
          expiresAt: string;
        }
      ).expiresAt;
    expect(await ends(cookie)).toBe(await ends(fresh));
  });

  const link = async (phone: string) => {
    const { verifier, challenge } = await pkce();
    const given = await appPost("/gate/app/watch", { challenge }, { cookie: phone });
    const { code } = (await given.json()) as { code: string };
    return () => appPost("/gate/app/session", { code, verifier });
  };
  const status = async (cookie: string) =>
    (await get("/gate/session", { headers: { cookie } })).status;

  it("is signed out with the phone, code or session, but not the other way round", async () => {
    const phone = await session();
    const paired = async () =>
      (await (await link(phone))()).headers.get("set-cookie")?.split(";")[0] ?? "";
    const [first, second] = [await paired(), await paired()];
    const unused = await link(phone);
    await post("/gate/signout", first);
    expect([await status(first), await status(second), await status(phone)]).toEqual([
      401, 200, 200,
    ]);
    await post("/gate/signout", phone);
    expect([await status(second), await status(phone)]).toEqual([401, 401]);
    expect((await unused()).status).toBe(403);
  });

  it("keeps the phone signed in while only the watch is used", async () => {
    const phone = await session();
    const cookie = (await (await link(phone))()).headers.get("set-cookie")?.split(";")[0] ?? "";
    await control("age", 7 * 60 * 60 * 1000);
    await post("/gate/active", cookie);
    await control("age", 2 * 60 * 60 * 1000);
    expect([await status(cookie), await status(phone)]).toEqual([200, 200]);
  });

  it("takes a long spoken prompt, up to a limit", async () => {
    const cookie = await session();
    const say = async (text: string) =>
      (await watch(cookie, "send", { computer: "pc", id: ID, thread: "busy", text })).status;
    expect(await say("\u0ba4".repeat(10_000))).toBe(200);
    expect(await say("x".repeat(70_000))).toBe(400);
  });

  it("does not vouch without a session, for another site or for a bad challenge", async () => {
    const cookie = await session();
    const { challenge } = await pkce();
    expect((await appPost("/gate/app/watch", { challenge })).status).toBe(401);
    expect(
      (await appPost("/gate/app/watch", { challenge }, { cookie, origin: "https://evil.example" }))
        .status,
    ).toBe(403);
    expect((await appPost("/gate/app/watch", { challenge: "x" }, { cookie })).status).toBe(403);
  });

  it("lists computers and chats, newest first, without archived ones or sub-agents", async () => {
    const cookie = await session();
    const { computers } = (await (await watch(cookie, "home")).json()) as {
      computers: { id: string; label: string; online: boolean; threads: { id: string; state: string }[] }[];
    };
    expect(computers.map((c) => [c.id, c.label, c.online])).toEqual([
      ["pc", "pc", true],
      ["mac", "MacBook", false],
      ["lab-2", "Lab", true],
    ]);
    expect(computers[0]?.threads.map((t) => [t.id, t.state])).toEqual([
      ["busy", "working"],
      ["asks", "waiting"],
      ["old", "done"],
    ]);
  });

  it("reads one chat in short", async () => {
    const cookie = await session();
    const chat = (await (await watch(cookie, "thread?computer=pc&thread=busy")).json()) as {
      state: string;
      run: string;
      options: unknown;
      messages: { text: string; cut: boolean; mine: boolean }[];
    };
    expect([chat.state, chat.run]).toEqual(["working", "run:1"]);
    expect(chat.options).toEqual([{ id: "ultracode", value: true }]);
    expect(chat.messages.map((m) => [m.mine, m.text.length, m.cut])).toEqual([
      [true, 2, false],
      [false, 4000, true],
    ]);
    expect((await watch(cookie, "thread?computer=pc&thread=nope")).status).toBe(404);
  });

  it("lists only accounts that can be used, with each model's options", async () => {
    const cookie = await session();
    expect(await (await watch(cookie, "accounts?computer=pc")).json()).toEqual({
      accounts: [
        {
          id: "claude",
          kind: "claudeAgent",
          name: "me@example.com",
          model: "opus",
          models: [
            { id: "small", name: "small", options: [] },
            {
              id: "opus",
              name: "Opus",
              options: [
                {
                  id: "effort",
                  label: "Reasoning",
                  choices: [
                    { id: "low", label: "Low" },
                    { id: "high", label: "High" },
                  ],
                  value: "high",
                },
                { id: "ultracode", label: "Ultracode", on: true, off: false, value: false },
                {
                  id: "serviceTier",
                  label: "Fast Mode",
                  on: "priority",
                  off: "default",
                  value: "default",
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("starts a chat, answers in one and stops a run", async () => {
    const cookie = await session();
    await calls(cookie);
    const started = await watch(cookie, "send", {
      computer: "pc",
      id: ID,
      project: "p1",
      account: "claude",
      model: "opus",
      options: [
        { id: "effort", value: "low" },
        { id: "ultracode", value: true },
      ],
      text: "Fix the  login page",
    });
    expect(await started.json()).toEqual({ thread: ID });
    const answered = await watch(cookie, "send", {
      computer: "pc",
      id: ID,
      thread: "busy",
      text: "yes",
    });
    expect(await answered.json()).toEqual({ thread: "busy" });
    const stopped = await watch(cookie, "stop", { computer: "pc", thread: "busy", run: "run:1" });
    expect(stopped.status).toBe(200);
    const [, launch, message, interrupt] = await calls(cookie);
    expect(launch?.auth).toBe("Bearer token-pc");
    expect([launch?.tag, launch?.payload.threadId, launch?.payload.title]).toEqual([
      "orchestration.launchThread",
      ID,
      "Fix the login page",
    ]);
    expect(launch?.payload.modelSelection).toEqual({
      instanceId: "claude",
      model: "opus",
      options: [
        { id: "effort", value: "low" },
        { id: "ultracode", value: true },
      ],
    });
    // A reply that names no model must not reset what the chat already uses.
    expect(message?.payload).not.toHaveProperty("modelSelection");
    expect([message?.payload.type, message?.payload.threadId, message?.payload.messageId]).toEqual([
      "message.dispatch",
      "busy",
      ID,
    ]);
    expect([interrupt?.payload.type, interrupt?.payload.runId]).toEqual(["run.interrupt", "run:1"]);
  });

  it("starts chats with the access the computer is set to, within its limit", async () => {
    const cookie = await session();
    await calls(cookie);
    const chat = { computer: "pc", id: ID, account: "claude", model: "opus", text: "hi" };
    for (const project of ["p1", "careful", "open"])
      expect((await watch(cookie, "send", { ...chat, project })).status).toBe(200);
    const launches = (await calls(cookie)).filter((c) => c.tag === "orchestration.launchThread");
    expect(launches.map((c) => c.payload.runtimeMode)).toEqual([
      "auto",
      "approval-required",
      "auto",
    ]);
  });

  it("refuses strangers, other sites, bad fields and unknown calls", async () => {
    const cookie = await session();
    const good = { computer: "pc", id: ID, thread: "busy", text: "yes" };
    expect((await watch("", "home")).status).toBe(401);
    expect((await watch("", "send", good)).status).toBe(401);
    expect(
      (await appPost("/gate/watch/send", good, { cookie, origin: "https://evil.example" })).status,
    ).toBe(403);
    for (const bad of [
      { ...good, id: "x" },
      { ...good, text: " " },
      { ...good, text: 1 },
      { ...good, thread: "../x" },
      { ...good, thread: undefined, project: "p1" },
      { ...good, account: "claude", model: "opus", options: "x" },
      { ...good, account: "claude", model: "opus", options: [null] },
      { ...good, account: "claude", model: "opus", options: [{ id: "effort", value: 3 }] },
    ])
      expect((await watch(cookie, "send", bad)).status).toBe(400);
    expect((await watch(cookie, "send", { ...good, computer: "other" })).status).toBe(404);
    expect((await watch(cookie, "send", { ...good, computer: "mac" })).status).toBe(503);
    expect((await watch(cookie, "nope")).status).toBe(404);
    const failed = await watch(cookie, "send", { ...good, text: "refuse me" });
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("secret");
  });
});
