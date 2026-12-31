import { writeFile } from "node:fs/promises";
import { get as httpGet, type IncomingHttpHeaders } from "node:http";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { generateKeyPair, SignJWT, UnsecuredJWT } from "jose";
import type { Miniflare, RequestInit } from "miniflare";
import { OLD_CONNECT_API } from "../../meshrouter/packages/contracts/src/legacyNames.ts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OLD_TOKEN_SECRET, OLD_WELL_KNOWN, OLD_X_HEADER } from "../../meshrouter/packages/contracts/src/legacyNames.ts";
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
      audienceList: await idToken({ aud: ["example", "other"] }),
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
      firebase: {
        apiKey: "public-key",
        authDomain: "meshrouter.example.net",
        projectId: "example",
      },
    });
    expect(info.createdAt).toEqual(expect.any(String));
    expect(Date.parse(info.expiresAt as string) - Date.now()).toBeGreaterThan(23 * 3600_000);
  });

  it("limits attempts per address, and strangers never use up anyone else's", async () => {
    const from = (ip: string, token = "x") => signIn(token, { "cf-connecting-ip": ip });
    // The second is one line's own IPv6 network, which can use any address in it.
    for (const at of [() => "203.0.113.1", (i: number) => `2001:db8:1:2::${i + 1}`]) {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) statuses.push((await from(at(i))).status);
      expect(statuses).toEqual([...Array(10).fill(403), 429]);
    }
    expect((await from("2001:db8:1:2:a:b:c:d")).status).toBe(429);
    expect((await from("2001:db8:1:3::1")).status).toBe(403);
    for (let i = 0; i < 30; i++) expect((await from(`203.0.113.${10 + i}`)).status).toBe(403);
    expect((await from("203.0.113.200", await idToken())).status).toBe(204);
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

  it("says when the idle limit ends the session, without counting the question as use", async () => {
    const cookie = await session();
    const info = async () =>
      (await (await get("/gate/session", { headers: { cookie } })).json()) as Record<
        string,
        string
      >;
    const fresh = await info();
    expect(Date.parse(fresh.createdAt!) - Date.now()).toBeLessThanOrEqual(0);
    expect(Date.parse(fresh.endsAt!) - Date.now()).toBeLessThanOrEqual(8 * 3600_000);
    await control("age", 7 * 3600_000);
    const idle = await info();
    expect(Date.parse(idle.endsAt!) - Date.now()).toBeLessThanOrEqual(3600_000);
    expect(Date.parse(idle.expiresAt!) - Date.now()).toBeGreaterThan(16 * 3600_000);
    await sleep(10);
    expect((await info()).endsAt).toBe(idle.endsAt);
    expect((await post("/gate/active", cookie)).status).toBe(204);
    expect(Date.parse((await info()).endsAt!)).toBeGreaterThan(Date.parse(idle.endsAt!));
    // Use moves only the idle end; the sign-in's start stays put.
    expect((await info()).createdAt).toBe(idle.createdAt);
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
    // Without it a list of 500 chats is eleven times larger on its way from the computer.
    expect(seen.headers["sec-websocket-extensions"]).toBe("permessage-deflate");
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

  it("relays preview tunnel bytes both ways for own computer and refuses another person's with 404", async () => {
    const { allowedEmails: _, ...rest } = SETTINGS;
    const other = await startGate({
      assetsDir: assets.out,
      apart: ["mac"],
      bindings: {
        GATE_SETTINGS: {
          ...rest,
          people: [
            { id: "one", emails: [OWNER] },
            { id: "two", emails: ["owner.two@example.net"] },
          ],
          computers: [
            { ...SETTINGS.computers[0]!, owner: "one" },
            { ...SETTINGS.computers[1]!, owner: "two" },
          ],
        },
        MESH_TOKEN_PC: "token-pc",
        MESH_TOKEN_MAC: "token-mac",
      },
    });
    try {
      const signedIn = await other.dispatchFetch(ORIGIN + "/gate/signin", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ idToken: await idToken() }),
      });
      expect(signedIn.status).toBe(204);
      const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";

      const own = await other.dispatchFetch(ORIGIN + "/env/pc/api/preview/tunnel?port=5173", {
        headers: { upgrade: "websocket", origin: ORIGIN, cookie },
      });
      expect(own.status).toBe(101);
      const socket = own.webSocket!;
      const received: (string | ArrayBuffer)[] = [];
      socket.addEventListener("message", (event) =>
        received.push(event.data as string | ArrayBuffer),
      );
      socket.accept();
      const payload = new Uint8Array([0x47, 0x45, 0x54, 0x20, 0x2f, 0x00, 0xff]);
      socket.send("headers");
      socket.send(payload);
      await until(() => received.length === 2);
      const seen = JSON.parse(received[0] as string) as {
        path: string;
        headers: Record<string, string>;
      };
      expect(seen.path).toBe("/api/preview/tunnel?port=5173");
      expect(seen.headers.authorization).toBe("Bearer token-pc");
      expect(seen.headers.cookie).toBeUndefined();
      expect([...new Uint8Array(received[1] as ArrayBuffer)]).toEqual([...payload]);
      socket.close(1000);

      const foreign = await other.dispatchFetch(ORIGIN + "/env/mac/api/preview/tunnel?port=5173", {
        headers: { upgrade: "websocket", origin: ORIGIN, cookie },
      });
      expect(foreign.status).toBe(404);
      expect(foreign.webSocket).toBeFalsy();
      expect(await foreign.text()).toBe('{"error":"unknown_computer"}');
    } finally {
      await other.dispose();
    }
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
    expect(refusedUpgrade.response.headers.has(`${OLD_X_HEADER}tunnel-port-refused`)).toBe(false);
    const deadPort = await open(cookie, "/env/pc/api/preview/tunnel?port=1");
    expect([deadPort.response.status, await deadPort.response.text()]).toEqual([
      502,
      '{"error":"computer_refused"}',
    ]);
    expect(deadPort.response.headers.get(`${OLD_X_HEADER}tunnel-port-refused`)).toBe("1");
    expect((await open(cookie, "/env/mac/ws")).response.status).toBe(503);
  });

  it("waits longer for the preview browser, which may have to be installed first", async () => {
    const cookie = await session();
    const [preview, other] = await Promise.all([
      open(cookie, "/env/pc/api/preview-stream/ws?slow=1"),
      open(cookie, "/env/pc/ws?slow=1"),
    ]);
    expect([preview.response.status, other.response.status]).toEqual([101, 503]);
    preview.socket.close(1000);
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
      ORIGIN.replace("https:", "http:"),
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
      "https://meshrouter-gate.example.workers.dev",
    ]) {
      const response = await get(`${host}/`, { headers: { cookie, accept: "text/html" } });
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("PRIVATE");
    }
  });

  it("sends plain http to https and nothing else", async () => {
    const cookie = await session();
    const response = await get(ORIGIN.replace("https:", "http:") + "/a?b=1", {
      headers: { cookie, accept: "text/html" },
      redirect: "manual",
    });
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/a?b=1`);
    expect(await response.text()).toBe("");
    const post = await get(ORIGIN.replace("https:", "http:") + "/gate/signout-all", {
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

  it("lets no computer fake the gate's mark for its sign-in page", async () => {
    const cookie = await session();
    const marked = await get("/env/pc/fake-mark", { headers: { cookie } });
    expect(marked.status).toBe(200);
    expect(marked.headers.has("x-meshrouter-signin")).toBe(false);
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
    // Chrome would run the first as a page of the site: it goes by the last type in the list.
    const fake = await get("/env/pc/fake.pdf", { headers: { cookie } });
    expect(fake.headers.get("content-type")).toBe("application/pdf");
    const list = await get("/env/pc/fake-list.pdf", { headers: { cookie } });
    expect(list.headers.get("content-security-policy")).toContain("sandbox");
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
      `${OLD_CONNECT_API.slice(1)}/mint-credential`,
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
      `${OLD_WELL_KNOWN.slice(1)}environment`,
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
        { id: "mac", label: "mac", online: false },
      ],
    });
    const response = await get("/env/mac/echo", { headers: { cookie } });
    expect([response.status, await response.text()]).toEqual([503, '{"error":"computer_offline"}']);
  });

  it("takes a computer's answer packed and passes it on whole", async () => {
    const cookie = await session();
    const response = await get("/env/pc/packed", { headers: { cookie } });
    expect(await response.json()).toEqual({ asked: "gzip" });
  });

  it("waits less for a computer that keeps not answering, and still sees it come back", async () => {
    const cookie = await session();
    const online = async () => {
      const response = await get("/gate/computers", { headers: { cookie } });
      const { computers } = (await response.json()) as { computers: { online: boolean }[] };
      return computers[0]!.online;
    };
    const stall = async (ms: number) =>
      (await post(`/env/pc/stall?${ms}`, cookie)).body?.cancel();
    try {
      await stall(10_000);
      expect(await online()).toBe(false);
      // One stall is not off: a slow answer still counts.
      await stall(1500);
      expect(await online()).toBe(true);

      await stall(10_000);
      for (let miss = 0; miss < 3; miss++) expect(await online()).toBe(false);
      // Back, but slower than the short wait: a full wait would see it, this list does not.
      // The asking goes on, so a later list does.
      await stall(1500);
      expect(await online()).toBe(false);
      expect(await online()).toBe(false);
      expect(await online()).toBe(true);
    } finally {
      await stall(0);
    }
  }, 30_000);

  it("routes a third computer with its own token and label", async () => {
    const settings = {
      ...SETTINGS,
      computers: [
        ...SETTINGS.computers,
        {
          id: "lab-2",
          label: "Lab",
          vpcServiceId: "service-3",
        },
      ],
    };
    const other = await startGate({
      assetsDir: assets.out,
      // A gate from before MeshRouter had its own names has the old one. The new one wins.
      bindings: {
        GATE_SETTINGS: settings,
        [`${OLD_TOKEN_SECRET}PC`]: "token-pc",
        [`${OLD_TOKEN_SECRET}LAB_2`]: "expired",
        MESH_TOKEN_LAB_2: "token-lab",
      },
    });
    try {
      const signedIn = await other.dispatchFetch(ORIGIN + "/gate/signin", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ idToken: await idToken() }),
      });
      const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
      const response = await other.dispatchFetch(ORIGIN + "/env/lab-2/echo", {
        headers: { cookie },
      });
      expect(await response.json()).toMatchObject({
        headers: { authorization: "Bearer token-lab" },
      });
      const computers = await other.dispatchFetch(ORIGIN + "/gate/computers", {
        headers: { cookie },
      });
      expect(await computers.json()).toMatchObject({
        computers: [{ id: "pc", online: true }, { id: "mac" }, { id: "lab-2", label: "Lab", online: true }],
      });
    } finally {
      await other.dispose();
    }
  });

  it("says when a computer refuses the gate's token, and gives up on a frozen one", async () => {
    const other = await startGate({
      assetsDir: assets.out,
      bindings: {
        GATE_SETTINGS: SETTINGS,
        MESH_TOKEN_PC: "expired",
        MESH_TOKEN_MAC: "frozen",
      },
    });
    try {
      const ask = (url: string, init: RequestInit = {}) => other.dispatchFetch(ORIGIN + url, init);
      const signedIn = await ask("/gate/signin", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ idToken: await idToken() }),
      });
      const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
      const read = async (url: string, headers: Record<string, string> = {}) => {
        const response = await ask(url, { headers: { cookie, ...headers } });
        return [response.status, await response.json()];
      };
      const nothing = { projects: [], threads: [] };
      const [list, home, chat, page, socket] = await Promise.all([
        read("/gate/computers"),
        read("/gate/watch/home"),
        read("/gate/watch/thread?computer=pc&thread=busy"),
        read("/env/mac/echo"),
        read("/env/mac/ws", { upgrade: "websocket", origin: ORIGIN }),
      ]);
      expect(list).toEqual([
        200,
        {
          computers: [
            { id: "pc", label: "pc", online: true, problem: "token" },
            { id: "mac", label: "mac", online: false },
          ],
        },
      ]);
      expect(home).toEqual([
        200,
        {
          computers: [
            { id: "pc", label: "pc", online: false, problem: "token", ...nothing },
            { id: "mac", label: "mac", online: false, problem: "slow", ...nothing },
          ],
        },
      ]);
      expect(chat).toEqual([502, { error: "computer_token" }]);
      expect(page).toEqual([503, { error: "computer_offline" }]);
      expect(socket).toEqual([503, { error: "computer_offline" }]);
    } finally {
      await other.dispose();
    }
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
      expect(html).not.toMatch(/pc/);
      expect(html).toContain("&quot;projectId&quot;:&quot;example&quot;");
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("frame-src https://meshrouter.example.net");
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
      "/gate/voice",
      "/gate/computers",
      "/gate/nothing",
      "/env/pc/echo",
      `/env/pc${OLD_WELL_KNOWN}environment`,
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
      expect(csp).toContain("object-src 'self'");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
      expect(response.headers.get("strict-transport-security")).toBeTruthy();
    }
    // An open page reads this to see that a new version was deployed.
    const build = await get("/build-id.json", { headers: { cookie } });
    expect(await build.json()).toEqual({ id: "0123456789abcdef" });
    expect(build.headers.get("cache-control")).toBe("no-store");
    expect((await get("/build-id.json")).status).toBe(401);
    const hashed = await get("/assets/app-abc.js", { headers: { cookie } });
    expect(hashed.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    for (const url of ["/assets/missing.js", "/assets/app-abc.js.map", "/_gate/csp.json"])
      expect((await get(url, { headers: { cookie, accept: "text/html" } })).status).toBe(404);
    const epub = await get("/epub-preview.html", { headers: { cookie } });
    expect(epub.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    await epub.body?.cancel();
  });

  it("packs the app's page for a browser that takes gzip, and only then", async () => {
    const cookie = await session();
    // Over the wire: `dispatchFetch` unpacks an answer and hides how it came.
    const listening = await mf.ready;
    const page = (acceptEncoding: string) =>
      new Promise<{ headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
        const headers = {
          cookie,
          accept: "text/html",
          "accept-encoding": acceptEncoding,
          "mf-original-url": `${ORIGIN}/`,
        };
        httpGet(listening, { headers }, (response) => {
          const parts: Buffer[] = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () =>
            resolve({ headers: response.headers, body: Buffer.concat(parts) }),
          );
        }).on("error", reject);
      });
    const packed = await page("gzip, deflate, br");
    expect(packed.headers["content-encoding"]).toBe("gzip");
    expect(packed.headers["cache-control"]).toBe("no-store, no-transform");
    expect(gunzipSync(packed.body).toString()).toContain('crossorigin="use-credentials"');
    const plain = await page("identity");
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body.toString()).toContain('crossorigin="use-credentials"');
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
  const { allowedEmails, computers, ...rest } = SETTINGS;
  const ME = { id: "me", emails: [OWNER] };
  const PEOPLE = {
    ...rest,
    people: [ME],
    computers: computers.map((one) => ({ ...one, owner: "me" })),
  };

  it.each([
    ["no Durable Object", { durable: false }],
    ["no settings", { bindings: {} }],
    ["no allowed emails", { bindings: { GATE_SETTINGS: { ...SETTINGS, allowedEmails: [] } } }],
    ["no Firebase settings", { bindings: { GATE_SETTINGS: { ...SETTINGS, firebase: {} } } }],
    ["settings that are not JSON", { bindings: { GATE_SETTINGS: "{" } }],
    // Test 8 of docs/guides/people-design.md.
    ["no people", { bindings: { GATE_SETTINGS: { ...PEOPLE, people: [] } } }],
    ["a computer without an owner", { bindings: { GATE_SETTINGS: { ...PEOPLE, computers } } }],
    [
      "an unknown owner",
      { bindings: { GATE_SETTINGS: { ...PEOPLE, computers: [{ ...computers[0]!, owner: "x" }] } } },
    ],
    [
      "an email of two people",
      { bindings: { GATE_SETTINGS: { ...PEOPLE, people: [ME, { ...ME, id: "other" }] } } },
    ],
    ["people and allowed emails", { bindings: { GATE_SETTINGS: { ...PEOPLE, allowedEmails } } }],
  ])("%s", async (_name, options) => {
    const broken = await startGate({ assetsDir: assets.out, ...options });
    try {
      const response = await broken.dispatchFetch(`${ORIGIN}/`, {
        headers: { accept: "text/html" },
      });
      expect(response.status).toBe(503);
      const body = await response.text();
      expect(body).not.toContain("PRIVATE");
      if (_name !== "no Durable Object") {
        expect(response.headers.get("content-type")).toContain("text/html");
        expect(body).toContain("MeshRouter is not configured");
      }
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

  it("says whether it has a key before recording", async () => {
    const response = await get("/gate/voice", { headers: { cookie: await session() } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ available: true });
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
      const voice = await other.dispatchFetch(`${ORIGIN}/gate/voice`, { headers: { cookie } });
      expect(await voice.json()).toEqual({ available: false });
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
      computers: {
        id: string;
        label: string;
        online: boolean;
        threads: { id: string; state: string }[];
      }[];
    };
    // The harness gives the mac no token, as if it was never set up.
    expect(computers.map((c) => [c.id, c.label, c.online])).toEqual([["pc", "pc", true]]);
    expect(computers[0]?.threads.map((t) => [t.id, t.state])).toEqual([
      ["busy", "working"],
      ["asks", "waiting"],
      ["old", "done"],
    ]);
  });

  it("lists both computers as off when neither is set up", async () => {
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
      const response = await other.dispatchFetch(`${ORIGIN}/gate/watch/home`, {
        headers: { cookie },
      });
      const nothing = { online: false, projects: [], threads: [] };
      expect(await response.json()).toEqual({
        computers: [
          { id: "pc", label: "pc", ...nothing },
          { id: "mac", label: "mac", ...nothing },
        ],
      });
    } finally {
      await other.dispose();
    }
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
    expect(chat).not.toHaveProperty("problem");
    expect((await watch(cookie, "thread?computer=pc&thread=nope")).status).toBe(404);
  });

  it("tells the person's messages from an agent's and the server's, and leaves ids out", async () => {
    const cookie = await session();
    const chat = (await (await watch(cookie, "thread?computer=pc&thread=helped")).json()) as {
      messages: { text: string; cut: boolean; mine: boolean; from?: string }[];
    };
    expect(chat.messages.map((m) => [m.mine, m.from, m.text, m.cut])).toEqual([
      [true, undefined, "Get the site ready", false],
      [false, "server", 'Agent "Check "every" link" completed.\nAgent failed.\nAgent finished.', true],
      [false, "server", 'Delegated task "Links" has a question', false],
      [false, "server", "Continue where you left off.", false],
      [false, "agent", "Please also check the menu", false],
      [false, undefined, "All done", false],
    ]);
  });

  it("counts a job's running agents, nested ones too, and stops those it can", async () => {
    const cookie = await session();
    const chat = (await (await watch(cookie, "thread?computer=pc&thread=busy")).json()) as {
      agents: unknown;
    };
    expect(chat.agents).toEqual({ running: 5, stoppable: 4, unreached: 0 });

    await calls(cookie);
    const stopped = await watch(cookie, "stop-agents", { computer: "pc", thread: "busy" });
    expect(stopped.status).toBe(200);
    const sent = (await calls(cookie)).filter((c) => c.tag === "orchestration.dispatchCommand");
    // Parents first. The chat itself, its finished agent and one that may be another chat's are
    // left alone. The provider's own ends with its parent, "helper", so it gets no stop.
    expect(sent.map((c) => [c.payload.type, c.payload.threadId])).toEqual([
      ["thread.stop", "helper"],
      ["thread.stop", "nested"],
      ["thread.stop", "builds"],
    ]);

    expect((await watch("", "stop-agents", { computer: "pc", thread: "busy" })).status).toBe(401);
    expect((await watch(cookie, "stop-agents", { computer: "pc" })).status).toBe(400);
    expect((await watch(cookie, "stop-agents", { computer: "mac", thread: "busy" })).status).toBe(
      503,
    );
  });

  it("stops named runs on an older computer, and says when some agents stay", async () => {
    const cookie = await session();
    const able = (on: string) => get(`/env/pc/thread-stop?${on}`, { headers: { cookie } });
    await able("off");
    try {
      await calls(cookie);
      const stopped = await watch(cookie, "stop-agents", { computer: "pc", thread: "busy" });
      expect([stopped.status, await stopped.json()]).toEqual([502, { error: "stop_incomplete" }]);
      // The waiting agents have no run to name, and an older computer stops nothing else.
      const sent = (await calls(cookie)).filter((c) => c.tag === "orchestration.dispatchCommand");
      expect(sent.map((c) => [c.payload.type, c.payload.threadId, c.payload.runId])).toEqual([
        ["run.interrupt", "helper", "run:h"],
      ]);
    } finally {
      await able("on");
    }
  });

  it("waits once for a linked computer that does not answer, and says it was not reached", async () => {
    const other = await startGate({
      assetsDir: assets.out,
      bindings: {
        GATE_SETTINGS: SETTINGS,
        MESH_TOKEN_PC: "token-pc",
        MESH_TOKEN_MAC: "token-mac",
      },
    });
    try {
      const signedIn = await other.dispatchFetch(`${ORIGIN}/gate/signin`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ idToken: await idToken() }),
      });
      const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
      const ask = async (path: string, body?: unknown) => {
        const started = performance.now();
        const response = await other.dispatchFetch(`${ORIGIN}${path}`, {
          headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
          ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
        });
        return {
          ms: performance.now() - started,
          status: response.status,
          text: await response.text(),
        };
      };
      const look = async () => {
        const { ms, text } = await ask("/gate/watch/thread?computer=pc&thread=busy");
        return { ms, agents: JSON.parse(text).agents };
      };
      const stop = () => ask("/gate/watch/stop-agents", { computer: "pc", thread: "busy" });
      const without = { running: 5, stoppable: 4, unreached: 1 };

      expect((await look()).agents).toEqual({ ...without, unreached: 0 });
      // A quick refusal is not remembered.
      await ask("/env/pc/linked?refuse");
      expect((await look()).agents).toEqual(without);
      await ask("/env/pc/linked?");
      expect((await look()).agents).toEqual({ ...without, unreached: 0 });
      expect((await stop()).text).toBe("{}");

      await ask("/env/pc/linked?silent");
      const first = await look();
      expect(first.agents).toEqual(without);
      expect(first.ms).toBeLessThan(4500);
      const second = await look();
      expect(second.agents).toEqual(without);
      expect(second.ms).toBeLessThan(1500);
      // Stop asks every computer again.
      const stopped = await stop();
      expect([stopped.status, stopped.text]).toEqual([200, '{"unreached":"1"}']);
      expect(stopped.ms).toBeGreaterThan(2500);
      await ask("/env/pc/linked?");
      expect((await stop()).text).toBe("{}");
      expect((await look()).agents.unreached).toBe(0);
    } finally {
      await other.dispose();
    }
  });

  it("says why the last run failed", async () => {
    const cookie = await session();
    const chat = (await (await watch(cookie, "thread?computer=pc&thread=broken")).json()) as {
      state: string;
      problem: string;
    };
    expect(chat.state).toBe("failed");
    expect(chat.problem).toMatch(/^Not found\. x+$/);
    expect(chat.problem).toHaveLength(300);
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
        {
          id: "api-openrouter",
          kind: "codex",
          name: "Work key",
          service: "OpenRouter",
          model: "z-ai/glm-5.4",
          models: [{ id: "z-ai/glm-5.4", name: "GLM 5.4", options: [] }],
        },
        {
          id: "plain",
          kind: "opencode",
          name: "plain",
          model: "first",
          models: [
            { id: "first", name: "first", options: [] },
            { id: "second", name: "second", options: [] },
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

    // OpenRouter's names for the newest model of a family start with "~".
    const model = "~openai/gpt-astra-latest";
    const latest = await watch(cookie, "send", {
      computer: "pc",
      id: ID,
      thread: "busy",
      account: "claude",
      model,
      text: "go on",
    });
    expect(latest.status).toBe(200);
    expect((await calls(cookie))[0]?.payload.modelSelection).toMatchObject({ model });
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

describe("scheduled computer checks", () => {
  it("reports a stopped test computer and recovery once", async () => {
    const alerts: string[] = [];
    const other = await startGate({
      assetsDir: assets.out,
      alerts,
      bindings: {
        GATE_SETTINGS: {
          ...SETTINGS,
          computers: [SETTINGS.computers[0]],
          monitoring: { format: "ntfy", webhookSecret: "MONITOR_WEBHOOK" },
        },
        MONITOR_WEBHOOK: "https://ntfy.sh/example-topic",
        MESH_TOKEN_PC: "token-pc",
      },
    });
    try {
      const signedIn = await other.dispatchFetch(ORIGIN + "/gate/signin", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ idToken: await idToken() }),
      });
      const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
      let time = Date.parse("2026-01-01T00:00:00Z");
      const poll = async () => {
        time += 300_000;
        return (await other.dispatchFetch(ORIGIN + `/__test/monitor?value=${time}`)).text();
      };
      const setDown = async (down: boolean) =>
        (
          await other.dispatchFetch(ORIGIN + "/env/pc/monitor-down?" + (down ? "on" : "off"), {
            headers: { cookie },
          })
        ).text();
      await poll();
      await other.dispatchFetch(ORIGIN + "/__test/drop-alarm");
      await setDown(true);
      for (let i = 0; i < 3; i++) await other.dispatchFetch(ORIGIN + "/__scheduled");
      expect(alerts).toHaveLength(0);
      await poll();
      expect(alerts).toHaveLength(0);
      await poll();
      await poll();
      expect(alerts).toEqual([expect.stringMatching(/: pc can't be reached since /)]);
      await setDown(false);
      await poll();
      await poll();
      expect(alerts).toEqual([
        expect.stringMatching(/: pc can't be reached since /),
        expect.stringMatching(/: pc can be reached again since /),
      ]);
    } finally {
      await other.dispose();
    }
  });
});
