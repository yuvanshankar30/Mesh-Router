import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildAssets, GATE_TAG } from "../scripts/build-assets.mjs";
import { fixtureAssets, idToken, ORIGIN, OWNER, startGate } from "./harness.ts";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const REFUSED = [403, '{"error":"refused"}'];
const PHONE = "iPhone 17 Pro";

let assets: Awaited<ReturnType<typeof fixtureAssets>>;
let mf: Miniflare;

beforeAll(async () => {
  assets = await fixtureAssets();
  mf = await startGate({ assetsDir: assets.out });
});
afterAll(async () => mf?.dispose());
beforeEach(async () => control("reset"));

type Reply = Awaited<ReturnType<Miniflare["dispatchFetch"]>>;
type Headers = Record<string, string>;

const get = (url: string, headers: Headers = {}) =>
  mf.dispatchFetch(ORIGIN + url, { redirect: "manual", headers });
const post = (url: string, body: unknown = {}, headers: Headers = {}) =>
  mf.dispatchFetch(ORIGIN + url, {
    method: "POST",
    redirect: "manual",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
async function control(action: string, value: string | number = "") {
  await (await get(`/__test/${action}?value=${value}`)).text();
}
const cookieOf = (response: Reply) => response.headers.get("set-cookie")?.split(";")[0] ?? "";
const answer = async (response: Reply) => {
  expect(response.headers.has("set-cookie")).toBe(false);
  return [response.status, await response.text()];
};
const status = async (cookie: string) => (await get("/gate/session", { cookie })).status;
const times = async (cookie: string) =>
  (await (await get("/gate/session", { cookie })).json()) as { expiresAt: string; endsAt: string };

async function browser(): Promise<string> {
  await control("reset");
  const response = await post("/gate/signin", { idToken: await idToken() });
  expect(response.status).toBe(204);
  return cookieOf(response);
}

async function pkce() {
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
  const verifier = b64(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: b64(new Uint8Array(digest)) };
}

async function makeCode(cookie: string): Promise<string> {
  const response = await post("/gate/devices/code", { idToken: await idToken() }, { cookie });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { code: string };
  expect(Object.keys(body)).toEqual(["code"]);
  expect(body.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return body.code;
}
const claim = (code: string, challenge: string, name = PHONE, headers: Headers = {}) =>
  post("/gate/app/connect", { code, challenge, name }, headers);
const numberOf = async (response: Reply) => {
  expect(response.status).toBe(200);
  return ((await response.json()) as { number: string }).number;
};
const approve = (cookie: string, number: string) =>
  post("/gate/devices/approve", { number }, { cookie });
const finish = (code: string, verifier: string, headers: Headers = {}) =>
  post("/gate/app/connect/finish", { code, verifier }, headers);

/** A code that a device has claimed, not approved yet. */
async function waiting(cookie: string, name = PHONE) {
  const { verifier, challenge } = await pkce();
  const code = await makeCode(cookie);
  const number = await numberOf(await claim(code, challenge, name));
  return { code, number, verifier, challenge };
}
async function approved(cookie: string, name = PHONE) {
  const made = await waiting(cookie, name);
  expect((await approve(cookie, made.number)).status).toBe(204);
  return made;
}
async function device(cookie: string, name = PHONE): Promise<string> {
  const { code, verifier } = await approved(cookie, name);
  const response = await finish(code, verifier);
  expect(response.status).toBe(204);
  return cookieOf(response);
}
async function watchOf(phone: string) {
  const { verifier, challenge } = await pkce();
  const given = await post("/gate/app/watch", { challenge }, { cookie: phone });
  expect(given.status).toBe(200);
  const { code } = (await given.json()) as { code: string };
  const response = await post("/gate/app/session", { code, verifier });
  expect(response.status).toBe(204);
  const maxAge = Number(/Max-Age=(\d+)/.exec(response.headers.get("set-cookie") ?? "")?.[1]);
  return { cookie: cookieOf(response), maxAge };
}

interface Row {
  id: string;
  name: string | null;
  email: string;
  createdAt: string;
  seenAt: string;
  current: boolean;
  watch: boolean;
}
const list = async (cookie: string) => {
  const response = await get("/gate/devices", { cookie });
  expect(response.status).toBe(200);
  return (await response.json()) as Row[];
};
const idOf = (cookie: string) =>
  crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(cookie.split("=")[1]))
    .then((digest) => Buffer.from(digest).toString("hex"));
const remove = async (by: string, cookie: string) =>
  post("/gate/devices/remove", { id: await idOf(cookie) }, { cookie: by });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(cookie: string) {
  const { webSocket: socket } = await get("/env/pc/ws", {
    upgrade: "websocket",
    origin: ORIGIN,
    cookie,
  });
  if (!socket) throw new Error("no socket");
  const messages: unknown[] = [];
  socket.addEventListener("message", (event) => messages.push(event.data));
  const closed = new Promise<{ code: number }>((resolve) =>
    socket.addEventListener("close", (event) => resolve(event)),
  );
  socket.accept();
  return { socket, messages, closed };
}

describe("connecting a device", () => {
  it("works once, for the device that claimed the code, after the browser approves", async () => {
    const cookie = await browser();
    const state = async () => (await get("/gate/devices/code", { cookie })).json();
    expect(await state()).toEqual({ state: "none", name: null, number: null });
    const { verifier, challenge } = await pkce();
    const code = await makeCode(cookie);
    expect(await state()).toEqual({ state: "open", name: null, number: null });
    const number = await numberOf(await claim(code, challenge));
    expect(number).toMatch(/^\d{4}$/);
    // A lost answer can be asked for again.
    expect(await numberOf(await claim(code, challenge))).toBe(number);
    expect(await state()).toEqual({ state: "waiting", name: PHONE, number });
    expect(await answer(await finish(code, verifier))).toEqual([202, ""]);
    expect((await approve(cookie, number)).status).toBe(204);
    expect(await state()).toEqual({ state: "approved", name: PHONE, number });

    const response = await finish(code, verifier);
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toMatch(
      /^__Host-mr_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/,
    );
    expect(await status(cookieOf(response))).toBe(200);
    expect(await state()).toEqual({ state: "none", name: null, number: null });
    expect(await answer(await finish(code, verifier))).toEqual(REFUSED);
    expect(await answer(await claim(code, challenge))).toEqual(REFUSED);
  });

  it("needs a fresh Google sign-in to make a code", async () => {
    const cookie = await browser();
    const now = Math.floor(Date.now() / 1000);
    for (const body of [
      {},
      { idToken: "x" },
      { idToken: await idToken({ auth_time: now - 301 }) },
      { idToken: await idToken({ email: "other@example.net" }) },
    ])
      expect(await answer(await post("/gate/devices/code", body, { cookie }))).toEqual(REFUSED);
  });

  it("refuses a second device, a wrong secret and malformed input", async () => {
    const cookie = await browser();
    const { code, number, verifier } = await waiting(cookie);
    const other = await pkce();
    expect(await answer(await claim(code, other.challenge))).toEqual(REFUSED);
    expect((await approve(cookie, number)).status).toBe(204);
    expect(await answer(await finish(code, other.verifier))).toEqual(REFUSED);
    for (const body of [{}, { code }, { code: "x", verifier }, { code: `MR-${code}`, verifier }])
      expect(await answer(await post("/gate/app/connect/finish", body))).toEqual(REFUSED);
    for (const body of [
      {},
      { code, challenge: other.challenge },
      { code, challenge: "x", name: "" },
    ])
      expect(await answer(await post("/gate/app/connect", body))).toEqual(REFUSED);
    // None of these spent it.
    expect((await finish(code, verifier)).status).toBe(204);
  });

  it("refuses a code nobody claimed, and one older than 5 minutes at every step", async () => {
    const cookie = await browser();
    const { verifier, challenge } = await pkce();
    const code = await makeCode(cookie);
    expect(await answer(await finish(code, verifier))).toEqual(REFUSED);
    await control("age-connects", 5 * 60_000);
    expect(await answer(await claim(code, challenge))).toEqual(REFUSED);

    const claimed = await waiting(cookie);
    await control("age-connects", 5 * 60_000);
    expect(await answer(await approve(cookie, claimed.number))).toEqual(REFUSED);

    const late = await approved(cookie);
    await control("age-connects", 5 * 60_000);
    expect(await answer(await finish(late.code, late.verifier))).toEqual(REFUSED);
    expect(await (await get("/gate/devices/code", { cookie })).json()).toMatchObject({
      state: "none",
    });
  });

  it("is approved only with the right number, by the session that made the code", async () => {
    const [cookie, other] = [await browser(), await browser()];
    const { code, number, verifier } = await waiting(cookie);
    const wrong = number === "0000" ? "0001" : "0000";
    expect(await answer(await approve(cookie, wrong))).toEqual(REFUSED);
    expect(await answer(await approve(cookie, ""))).toEqual(REFUSED);
    expect(await answer(await approve(other, number))).toEqual(REFUSED);
    expect(await (await get("/gate/devices/code", { cookie: other })).json()).toMatchObject({
      state: "none",
    });
    expect(await answer(await finish(code, verifier))).toEqual([202, ""]);
    // An unclaimed code has no number to approve.
    await makeCode(other);
    expect(await answer(await approve(other, "null"))).toEqual(REFUSED);
  });

  it("refuses other origins, and web pages altogether", async () => {
    const cookie = await browser();
    const { verifier, challenge } = await pkce();
    const code = await makeCode(cookie);
    const claimedFrom: Headers[] = [
      { origin: "https://evil.example" },
      { origin: "null" },
      { "sec-fetch-site": "same-origin" },
    ];
    for (const headers of claimedFrom)
      expect(await answer(await claim(code, challenge, PHONE, headers))).toEqual(REFUSED);
    const number = await numberOf(await claim(code, challenge));
    expect((await approve(cookie, number)).status).toBe(204);
    const finishedFrom: Headers[] = [
      { origin: "https://evil.example" },
      { "sec-fetch-site": "same-origin" },
      { "sec-fetch-site": "cross-site" },
    ];
    for (const headers of finishedFrom)
      expect((await finish(code, verifier, headers)).status).toBe(403);
    for (const url of ["code", "approve", "remove"])
      expect(
        (await post(`/gate/devices/${url}`, {}, { cookie, origin: "https://evil.example" })).status,
      ).toBe(403);
    expect((await finish(code, verifier)).status).toBe(204);
  });

  it("dies with the browser session that made it", async () => {
    for (const out of ["/gate/signout", "/gate/signout-all"]) {
      const cookie = await browser();
      const open = await makeCode(cookie);
      expect((await post(out, {}, { cookie })).status).toBe(204);
      expect(await answer(await claim(open, (await pkce()).challenge))).toEqual(REFUSED);

      const second = await browser();
      // Between approve and finish.
      const { code, verifier } = await approved(second);
      expect((await post(out, {}, { cookie: second })).status).toBe(204);
      expect(await answer(await finish(code, verifier))).toEqual(REFUSED);
    }
    const cookie = await browser();
    const { code, verifier } = await approved(cookie);
    await control("age", 8 * HOUR);
    expect(await answer(await finish(code, verifier))).toEqual(REFUSED);
  });

  it("refuses an email that has left the list", async () => {
    for (const lever of ["rename", "rename-connects"]) {
      const { code, verifier } = await approved(await browser());
      await control(lever, "stranger@example.com");
      expect(await answer(await finish(code, verifier))).toEqual(REFUSED);
    }
  });

  it("keeps only the newest code of a browser", async () => {
    const [cookie, other] = [await browser(), await browser()];
    const elsewhere = await approved(other);
    const old = await approved(cookie);
    const { challenge } = await pkce();
    const next = await makeCode(cookie);
    expect(await answer(await finish(old.code, old.verifier))).toEqual(REFUSED);
    expect(await answer(await approve(cookie, old.number))).toEqual(REFUSED);
    expect((await claim(next, challenge)).status).toBe(200);
    expect((await finish(elsewhere.code, elsewhere.verifier)).status).toBe(204);
  });

  it("does not mix connect codes with the older one-time codes", async () => {
    const cookie = await browser();
    const { code, verifier } = await approved(cookie);
    expect(await answer(await post("/gate/app/session", { code, verifier }))).toEqual(REFUSED);
    const mine = await pkce();
    const given = await post("/gate/app/watch", { challenge: mine.challenge }, { cookie });
    const { code: watchCode } = (await given.json()) as { code: string };
    expect(await answer(await claim(watchCode, mine.challenge))).toEqual(REFUSED);
    expect(await answer(await finish(watchCode, mine.verifier))).toEqual(REFUSED);
  });

  it("ends the session the app had before", async () => {
    const cookie = await browser();
    const old = await device(cookie);
    const { code, verifier } = await approved(cookie);
    const response = await finish(code, verifier, { cookie: old });
    expect(response.status).toBe(204);
    expect(await status(cookieOf(response))).toBe(200);
    expect(await answer(await get("/gate/session", { cookie: old }))).toEqual([
      401,
      '{"error":"signed_out"}',
    ]);
  });
});

describe("limits", () => {
  it("counts 60 tries a minute per address, apart from the Google sign-in", async () => {
    const { verifier, challenge } = await pkce();
    const from = { "cf-connecting-ip": "203.0.113.7" };
    const statuses = [];
    for (let i = 0; i < 61; i++)
      statuses.push(
        (await (i % 2 ? finish(verifier, verifier, from) : claim(verifier, challenge, "", from)))
          .status,
      );
    expect(statuses).toEqual([...Array(60).fill(403), 429]);
    expect((await finish(verifier, verifier, from)).status).toBe(429);
    const other = { "cf-connecting-ip": "203.0.113.8" };
    expect((await finish(verifier, verifier, other)).status).toBe(403);
    expect((await post("/gate/signin", { idToken: await idToken() }, from)).status).toBe(204);
  });

  it("makes 10 codes a minute per session", async () => {
    const [cookie, other] = [await browser(), await browser()];
    for (let i = 0; i < 10; i++) await makeCode(cookie);
    const body = { idToken: await idToken() };
    expect((await post("/gate/devices/code", body, { cookie })).status).toBe(429);
    await makeCode(other);
  });
});

describe("who may manage devices", () => {
  const calls: [string, string, unknown?][] = [
    ["GET", "/gate/devices"],
    ["GET", "/gate/devices/code"],
    ["POST", "/gate/devices/code", { idToken: "x" }],
    ["POST", "/gate/devices/approve", { number: "0000" }],
    ["POST", "/gate/devices/remove", { id: "x" }],
    ["GET", "/gate/devices/other"],
  ];
  const all = async (cookie: string) => {
    const headers: Headers = cookie ? { cookie } : {};
    const answers = [];
    for (const [method, url, body] of calls)
      answers.push(
        await answer(await (method === "GET" ? get(url, headers) : post(url, body, headers))),
      );
    return answers;
  };

  it("is the website only", async () => {
    const phone = await device(await browser());
    const { cookie: watch } = await watchOf(phone);
    for (const cookie of [phone, watch])
      expect(await all(cookie)).toEqual(calls.map(() => [403, '{"error":"website_only"}']));
    expect(await all("")).toEqual(calls.map(() => [401, '{"error":"signed_out"}']));
    expect((await get("/gate/devices/other", { cookie: await browser() })).status).toBe(404);
  });

  it("lets a phone vouch for two watches, and a watch for none", async () => {
    const phone = await device(await browser());
    const [one, two] = [await watchOf(phone), await watchOf(phone)];
    expect([await status(one.cookie), await status(two.cookie)]).toEqual([200, 200]);
    const { challenge } = await pkce();
    expect(
      await answer(await post("/gate/app/watch", { challenge }, { cookie: one.cookie })),
    ).toEqual(REFUSED);
  });
});

describe("how long a session lasts", () => {
  it("a device outlives a day and other sign-ins, while browsers do not", async () => {
    const cookie = await browser();
    const phone = await device(cookie);
    const { cookie: watch } = await watchOf(phone);
    await control("age", 25 * HOUR);
    const next = await post("/gate/signin", { idToken: await idToken() });
    expect(next.headers.get("set-cookie")).toContain("Max-Age=86400;");
    expect([await status(phone), await status(watch), await status(cookie)]).toEqual([
      200, 200, 401,
    ]);
    await device(cookieOf(next));
    expect(await status(phone)).toBe(200);

    const idle = await browser();
    await control("age", 8 * HOUR);
    expect(await status(idle)).toBe(401);
  });

  it("a device ends after 14 unused days, and its watch with it", async () => {
    const phone = await device(await browser());
    const watch = await watchOf(phone);
    expect(watch.maxAge).toBeGreaterThan((30 * DAY) / 1000 - 60);
    await control("age", 14 * DAY - HOUR);
    expect([await status(phone), await status(watch.cookie)]).toEqual([200, 200]);
    // Use of the phone keeps its watch in, and the other way round.
    await post("/gate/active", {}, { cookie: phone });
    await control("age", 7 * DAY);
    expect([await status(watch.cookie), await status(phone)]).toEqual([200, 200]);
    expect(await times(watch.cookie)).toEqual(await times(phone));
    const late = await watchOf(phone);
    expect(late.maxAge).toBeGreaterThan((9 * DAY) / 1000);
    expect(late.maxAge).toBeLessThan((9 * DAY + 2 * HOUR) / 1000);
    await control("age", 7 * DAY);
    expect(await answer(await get("/gate/session", { cookie: watch.cookie }))).toEqual([
      401,
      '{"error":"signed_out"}',
    ]);
    expect(await answer(await get("/gate/session", { cookie: phone }))).toEqual([
      401,
      '{"error":"signed_out"}',
    ]);
  });

  it("a device ends after 30 days even when it is used, and its watch with it", async () => {
    const phone = await device(await browser());
    const { cookie: watch } = await watchOf(phone);
    for (let day = 10; day < 30; day += 10) {
      await control("age", 10 * DAY);
      expect((await post("/gate/active", {}, { cookie: watch })).status).toBe(204);
      expect([await status(phone), await status(watch)]).toEqual([200, 200]);
    }
    await control("age", 10 * DAY);
    expect([await status(watch), await status(phone)]).toEqual([401, 401]);
  });

  it("closes a device's live socket when its time is up", async () => {
    const phone = await device(await browser());
    const live = await open(phone);
    await control("age", 14 * DAY - 2000);
    await control("rearm");
    expect((await live.closed).code).toBe(4401);
  });
});

describe("the list of devices", () => {
  it("shows devices and browsers, and nothing that signs anyone in", async () => {
    const cookie = await browser();
    await post("/gate/signout-all", {}, { cookie });
    const [own, old] = [await browser(), await browser()];
    const phone = await device(own);
    const mac = await device(own, "Example Mac");
    const { cookie: watch } = await watchOf(phone);
    const code = await makeCode(own);
    const rows = await list(own);
    const row = async (of: string) => {
      const id = await idOf(of);
      return rows.find((one) => one.id === id);
    };
    expect(rows).toHaveLength(4);
    expect(await row(own)).toMatchObject({ name: null, current: true, watch: false });
    expect(await row(old)).toMatchObject({ name: null, current: false, watch: false });
    expect(await row(phone)).toEqual({
      id: await idOf(phone),
      name: PHONE,
      email: OWNER,
      createdAt: expect.stringMatching(/^\d{4}-.*Z$/),
      seenAt: expect.stringMatching(/^\d{4}-.*Z$/),
      current: false,
      watch: true,
    });
    expect(await row(mac)).toMatchObject({ name: "Example Mac", watch: false });
    const text = JSON.stringify(rows);
    for (const secret of [own, old, phone, mac, watch])
      expect(text).not.toContain(secret.split("=")[1]);
    expect(text).not.toContain(code);
    expect(text).not.toContain(await idOf(watch));
    // The hash in the list is not a way in.
    expect(await status(`__Host-mr_session=${(await idOf(phone)).slice(0, 43)}`)).toBe(401);
  });

  it("cleans the names devices give themselves", async () => {
    const cookie = await browser();
    for (const [given, kept] of [
      ["\u202eiPhone\u0000\u200b\n 17\u2066", "iPhone 17"],
      ["\u200b\u0007 ", "Device"],
      ["", "Device"],
      ["x".repeat(60), "x".repeat(40)],
      ["<b>Mac</b>", "<b>Mac</b>"],
    ] as const) {
      await waiting(cookie, given);
      const state = (await (await get("/gate/devices/code", { cookie })).json()) as {
        name: string;
      };
      expect(state.name).toBe(kept);
    }
  });
});

describe("removing a device", () => {
  it("closes its sockets, ends its watch, tells it, and leaves the others alone", async () => {
    const cookie = await browser();
    const [phone, mac] = [await device(cookie), await device(cookie, "Example Mac")];
    const { cookie: watch } = await watchOf(phone);
    const [gone, watching, kept] = [await open(phone), await open(watch), await open(mac)];
    expect((await remove(cookie, phone)).status).toBe(204);
    expect(await gone.closed).toMatchObject({ code: 4401 });
    expect(await watching.closed).toMatchObject({ code: 4401 });
    kept.socket.send("still here");
    for (let i = 0; i < 200 && !kept.messages.includes("still here"); i++) await sleep(25);
    expect(kept.messages).toContain("still here");
    kept.socket.close(1000);

    const told = [401, '{"error":"signed_out","removed":true}'];
    for (const url of ["/gate/session", "/env/pc/echo", "/assets/app-abc.js"])
      expect(await answer(await get(url, { cookie: phone }))).toEqual(told);
    expect(await status(watch)).toBe(401);
    expect([await status(mac), await status(cookie)]).toEqual([200, 200]);
    const names = (await list(cookie)).map((row) => row.name);
    expect(names).toContain("Example Mac");
    expect((await list(cookie)).map((row) => row.id)).not.toContain(await idOf(phone));
    // Removing it again changes nothing.
    expect((await remove(cookie, phone)).status).toBe(204);
    expect(await answer(await get("/gate/session", { cookie: phone }))).toEqual(told);
    expect((await post("/gate/devices/remove", {}, { cookie })).status).toBe(400);

    await control("age", 30 * DAY);
    expect(await answer(await get("/gate/session", { cookie: phone }))).toEqual([
      401,
      '{"error":"signed_out"}',
    ]);
  });

  it("also ends another browser", async () => {
    const [cookie, other] = [await browser(), await browser()];
    expect((await remove(cookie, other)).status).toBe(204);
    expect([await status(other), await status(cookie)]).toEqual([401, 200]);
  });

  it("is what signing out everywhere does to devices, but not to one that had expired", async () => {
    const expired = await device(await browser());
    await control("age", 14 * DAY);
    const cookie = await browser();
    const phone = await device(cookie);
    expect((await post("/gate/signout-all", {}, { cookie })).status).toBe(204);
    expect(await (await get("/gate/session", { cookie: phone })).json()).toEqual({
      error: "signed_out",
      removed: true,
    });
    expect(await (await get("/gate/session", { cookie: expired })).json()).toEqual({
      error: "signed_out",
    });
  });

  it("is not a device's own sign-out", async () => {
    const phone = await device(await browser());
    expect((await post("/gate/signout", {}, { cookie: phone })).status).toBe(204);
    expect(await (await get("/gate/session", { cookie: phone })).json()).toEqual({
      error: "signed_out",
    });
  });
});

describe("pages", () => {
  it("serves the connect page with the strict sign-in rules, signed in or not", async () => {
    const cookie = await browser();
    const signIn = (await get("/", { accept: "text/html" })).headers;
    const headers: Headers[] = [{}, { cookie }];
    for (const one of headers) {
      const response = await get("/signin/connect", one);
      expect(response.status).toBe(200);
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp).toBe(signIn.get("content-security-policy"));
      expect(csp).toContain("script-src 'self' https://apis.google.com;");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toMatch(/unsafe/);
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
      expect(response.headers.has("x-meshrouter-signin")).toBe(false);
      expect(await response.text()).not.toContain("PRIVATE-APP");
    }
    expect((await post("/signin/connect", {}, { cookie })).status).toBe(405);
  });

  it("marks the page that means signed out, for the Mac app", async () => {
    const cookie = await browser();
    for (const url of ["/", "/settings/general"])
      expect((await get(url, { accept: "text/html" })).headers.get("x-meshrouter-signin")).toBe(
        "1",
      );
    expect((await get("/", { cookie })).headers.has("x-meshrouter-signin")).toBe(false);
  });

  it("tags the app's pages once, and fails for a page without a head", async () => {
    const fresh = await fixtureAssets();
    for (const name of ["index.html", "epub-preview.html"]) {
      const html = await readFile(path.join(fresh.out, name), "utf8");
      expect(html.split(GATE_TAG)).toHaveLength(2);
      expect(html).toContain(`<head>${GATE_TAG}`);
    }
    const again = path.join(fresh.dir, "again");
    await mkdir(again);
    const tagged = await readFile(path.join(fresh.out, "index.html"), "utf8");
    await writeFile(path.join(again, "index.html"), tagged);
    const out = path.join(fresh.dir, "out-again");
    await buildAssets({ appDist: again, out });
    expect(await readFile(path.join(out, "index.html"), "utf8")).toBe(tagged);

    await writeFile(path.join(fresh.app, "index.html"), "<!doctype html><header>x</header>");
    await expect(buildAssets({ appDist: fresh.app, out: fresh.out })).rejects.toThrow(
      "index.html has no <head>",
    );
  });
});
