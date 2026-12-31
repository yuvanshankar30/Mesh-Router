// Tests 1 to 8 of docs/guides/people-design.md: two people, each with a stand-in computer of their
// own. After every test, B's computer must have heard nothing that B did not ask for.
import type { Miniflare } from "miniflare";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SavedRow } from "../src/saved.ts";
import type { Settings } from "../src/settings.ts";
import { fixtureAssets, gateOptions, idToken, ORIGIN, SETTINGS, startGate } from "./harness.ts";

const A = "a@kite.example";
const A_TWO = "a.two@kite.example";
const B = "b@kite.example";
const { allowedEmails: _, ...rest } = SETTINGS;
const BOTH: Settings = {
  ...rest,
  people: [
    { id: "person-a", emails: [A, A_TWO] },
    { id: "person-b", emails: [B] },
  ],
  computers: [
    { id: "a-mac", label: "MacBook of A", owner: "person-a", vpcServiceId: "service-a" },
    { id: "b-mac", label: "MacBook of B", owner: "person-b", vpcServiceId: "service-b" },
  ],
};
const ONLY_B: Settings = {
  ...BOTH,
  people: BOTH.people!.slice(1),
  computers: BOTH.computers.slice(1),
};
const UNKNOWN = [404, '{"error":"unknown_computer"}'];
const REFUSED = [403, '{"error":"refused"}'];
const SIGNED_OUT = [401, '{"error":"signed_out"}'];

let assetsDir: string;
let mf: Miniflare;

const optionsFor = (settings: Settings) => ({
  assetsDir,
  apart: ["a-mac", "b-mac"],
  bindings: {
    GATE_SETTINGS: settings,
    MESH_TOKEN_A_MAC: "token-a",
    MESH_TOKEN_B_MAC: "token-b",
    GROQ_API_KEY: "groq-key",
  },
});
/** Starts the gate again with new settings, on what it had stored, as a deploy does. */
const deploy = async (settings: Settings) => mf.setOptions(await gateOptions(optionsFor(settings)));

beforeAll(async () => {
  assetsDir = (await fixtureAssets()).out;
  mf = await startGate(optionsFor(BOTH));
});
afterAll(async () => mf?.dispose());
beforeEach(async () => {
  await control("reset");
  await askedOfB();
});
afterEach(async () => {
  expect(await askedOfB()).toEqual([]);
});

type Reply = Awaited<ReturnType<Miniflare["dispatchFetch"]>>;
type Headers = Record<string, string>;

const call = (method: string, url: string, cookie = "", body?: unknown, headers: Headers = {}) =>
  mf.dispatchFetch(ORIGIN + url, {
    method,
    redirect: "manual",
    headers: { origin: ORIGIN, "content-type": "application/json", cookie, ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
const get = (url: string, cookie = "") => call("GET", url, cookie);
const post = (url: string, cookie: string, body: unknown = {}) => call("POST", url, cookie, body);
const control = async (action: string, value = "") =>
  (await get(`/__test/${action}?value=${value}`)).text();
const answer = async (response: Reply) => [response.status, await response.text()];
const cookieOf = (response: Reply) => {
  expect(response.status).toBe(204);
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
};
const status = async (cookie: string) => (await get("/gate/session", cookie)).status;
const emailOf = async (cookie: string) =>
  ((await (await get("/gate/session", cookie)).json()) as { email: string }).email;
const hashOf = async (cookie: string) => {
  const token = new TextEncoder().encode(cookie.split("=")[1]);
  return Buffer.from(await crypto.subtle.digest("SHA-256", token)).toString("hex");
};

async function browser(email: string): Promise<string> {
  await control("reset");
  return cookieOf(await post("/gate/signin", "", { idToken: await idToken({ email }) }));
}

let lookingB: string | undefined;
/** What B's computer was asked since the last time. B's own browser asks it, uncounted. */
async function askedOfB(): Promise<string[]> {
  if (!lookingB || (await status(lookingB)) !== 200) lookingB = await browser(B);
  return (await (await get("/env/b-mac/asked", lookingB)).json()) as string[];
}

async function pkce() {
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: Buffer.from(digest).toString("base64url") };
}
/** A code of a browser that a device has claimed and the browser has approved. */
async function approved(cookie: string, email: string) {
  const { verifier, challenge } = await pkce();
  const made = await post("/gate/devices/code", cookie, { idToken: await idToken({ email }) });
  const { code } = (await made.json()) as { code: string };
  const claimed = await post("/gate/app/connect", "", { code, challenge, name: "Phone" });
  const { number } = (await claimed.json()) as { number: string };
  expect((await post("/gate/devices/approve", cookie, { number })).status).toBe(204);
  return { code, verifier };
}
const phone = async (cookie: string, email: string) =>
  cookieOf(await post("/gate/app/connect/finish", "", await approved(cookie, email)));
/** The older one-time code of a phone app's Google sign-in. */
async function appCode(email: string) {
  const { verifier, challenge } = await pkce();
  const made = await post("/gate/app/code", "", { idToken: await idToken({ email }), challenge });
  return { code: ((await made.json()) as { code: string }).code, verifier };
}
async function watchCode(cookie: string, more = {}) {
  const { verifier, challenge } = await pkce();
  const made = await post("/gate/app/watch", cookie, { challenge, ...more });
  return { code: ((await made.json()) as { code: string }).code, verifier };
}
const watch = async (cookie: string) =>
  cookieOf(await post("/gate/app/session", "", await watchCode(cookie)));

async function open(cookie: string, url: string) {
  const response = await call("GET", url, cookie, undefined, { upgrade: "websocket" });
  const socket = response.webSocket;
  if (!socket) return { response, socket: null as never, messages: [], closed: null as never };
  const messages: unknown[] = [];
  socket.addEventListener("message", (event) => messages.push(event.data));
  const closed = new Promise<number>((resolve) =>
    socket.addEventListener("close", (event) => resolve(event.code)),
  );
  socket.accept();
  return { response, socket, messages, closed };
}
const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
async function works(live: Awaited<ReturnType<typeof open>>) {
  const said = `hello ${live.messages.length}`;
  live.socket.send(said);
  await until(() => live.messages.includes(said));
}

const row = (computer: string, sessionId: string, more: Partial<SavedRow> = {}): SavedRow => ({
  sessionId,
  computer,
  title: `Chat ${sessionId}`,
  status: "ready",
  provider: "claudeAgent",
  accountLabel: "Work",
  createdAt: "2026-12-26T10:00:00.000Z",
  updatedAt: "2026-12-26T10:00:00.000Z",
  summary: "",
  ...more,
});
const save = (cookie: string, upsert: unknown[], remove: unknown[] = []) =>
  post("/gate/saved", cookie, { upsert, remove });
const saved = async (cookie: string) =>
  ((await (await get("/gate/saved", cookie)).json()) as { rows: SavedRow[] }).rows;
const say = (cookie: string) =>
  call("POST", "/gate/transcribe", cookie, "", { "content-type": "audio/webm" });

describe("test 1: lists", () => {
  it("hold only the caller's own computers, chats and devices", async () => {
    const [a, b] = [await browser(A), await browser(B)];
    const aPhone = await phone(a, A);
    const aWatch = await watch(aPhone);
    await askedOfB();
    expect((await save(a, [row("a-mac", "one")])).status).toBe(204);
    expect((await save(b, [row("b-mac", "two")])).status).toBe(204);
    for (const cookie of [a, aPhone, aWatch, await browser(A_TWO)]) {
      expect(await (await get("/gate/computers", cookie)).json()).toEqual({
        computers: [{ id: "a-mac", label: "MacBook of A", online: true }],
      });
      const home = await (await get("/gate/watch/home", cookie)).json();
      expect((home as { computers: { id: string }[] }).computers.map(({ id }) => id)).toEqual([
        "a-mac",
      ]);
      expect((await saved(cookie)).map(({ sessionId }) => sessionId)).toEqual(["one"]);
    }
    const devices = (await (await get("/gate/devices", a)).json()) as { email: string }[];
    expect(new Set(devices.map(({ email }) => email))).toEqual(new Set([A, A_TWO]));

    expect((await saved(b)).map(({ sessionId }) => sessionId)).toEqual(["two"]);
    expect(await askedOfB()).toEqual([]);
    expect(await (await get("/gate/computers", b)).json()).toEqual({
      computers: [{ id: "b-mac", label: "MacBook of B", online: true }],
    });
    expect(await askedOfB()).toEqual(["GET /api/auth/session"]);
  });
});

describe("test 2: another person's computer", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const message = { id, text: "Hi", thread: "busy" };
  const calls = (at: string): [string, string, unknown?][] => [
    ["GET", `/env/${at}`],
    ["GET", `/env/${at}/echo`],
    ["HEAD", `/env/${at}/echo`],
    ["POST", `/env/${at}/echo`, { text: "x" }],
    ["PUT", `/env/${at}/api/files/note.txt`, "x".repeat(100_000)],
    ["DELETE", `/env/${at}/echo`],
    ["GET", `/env/${at}/api/assets/signed-token-b/note.txt`],
    ["GET", `/env/${at}/file.pdf`],
    ["GET", `/env/${at}/oauth/token`],
    ["GET", `/env/${at}/a%2fb`],
    ["GET", `/gate/watch/thread?computer=${at}&thread=busy`],
    ["GET", `/gate/watch/accounts?computer=${at}`],
    ["POST", "/gate/watch/send", { computer: at, ...message }],
    ["POST", "/gate/watch/stop", { computer: at, thread: "busy", run: "run:1" }],
    ["POST", "/gate/watch/stop-agents", { computer: at, thread: "busy" }],
    ["POST", "/gate/saved", { upsert: [row(at, "one")], remove: [] }],
    ["POST", "/gate/saved", { upsert: [], remove: [{ computer: at, sessionId: "one" }] }],
  ];

  it("answers every call exactly like a made-up one", async () => {
    const a = await browser(A);
    const aPhone = await phone(a, A);
    for (const cookie of [a, aPhone, await watch(aPhone)]) {
      const made = calls("made-up");
      for (const [index, [method, url, body]] of calls("b-mac").entries()) {
        const found = await answer(await call(method, url, cookie, body));
        const [, other, same] = made[index]!;
        expect([url, found]).toEqual([url, await answer(await call(method, other, cookie, same))]);
        // A HEAD has no body to compare.
        if (method === "HEAD") expect(found[0]).toBe(404);
        else expect([url, found]).toEqual([url, UNKNOWN]);
      }
      for (const url of ["ws", "api/preview-stream/ws", "api/preview/tunnel?port=1"])
        for (const at of ["b-mac", "made-up"])
          expect(await answer((await open(cookie, `/env/${at}/${url}`)).response)).toEqual(UNKNOWN);
    }
  });

  it("is refused by the object too, when a live connection gets past the Worker", async () => {
    const hash = await hashOf(await browser(A));
    const relay = (at: string) => open("", `/__test/relay/${hash}?value=${at}`);
    for (const at of ["b-mac", "made-up"])
      expect(await answer((await relay(at)).response)).toEqual(UNKNOWN);
    const own = await relay("a-mac");
    expect(own.response.status).toBe(101);
    own.socket.close(1000);
  });

  it("gets no message once the session is not its owner's", async () => {
    const live = await open(await browser(A), "/env/a-mac/ws");
    await works(live);
    const b = await browser(B);
    await control("rename", B);
    live.socket.send("secret");
    expect(await live.closed).toBe(4401);
    expect(live.messages).not.toContain("secret");
    expect(await status(b)).toBe(200);
    lookingB = undefined;
  });

  it("leaves another person's devices alone, and says no more than for a made-up one", async () => {
    const [a, b] = [await browser(A), await browser(B)];
    const bPhone = await phone(b, B);
    for (const id of [await hashOf(bPhone), await hashOf(b), "made-up"])
      expect(await answer(await post("/gate/devices/remove", a, { id }))).toEqual([204, ""]);
    expect([await status(bPhone), await status(b)]).toEqual([200, 200]);
  });
});

describe("test 3: path tricks", () => {
  it("never lead from A's computer to B's", async () => {
    const a = await browser(A);
    for (const url of [
      "/env/a-mac/../b-mac/echo",
      "/env/a-mac/%2e%2e/b-mac/echo",
      "/env/a-mac/%2E%2E/b-mac/echo",
      "/env/a-mac/..%2fb-mac/echo",
      "/env/a-mac/%2e%2e%2fb-mac/echo",
      "/env/a-mac/..%5cb-mac/echo",
      "/env/a-mac/..;/b-mac/echo",
      "/env/a-mac/%252e%252e/b-mac/echo",
      "/env/a-mac//env/b-mac/echo",
      "/env/a-mac/env/b-mac/echo",
      "/env/a-mac%2f..%2fb-mac/echo",
      "/env/./b-mac/echo",
      "/env//b-mac/echo",
      "/env/B-MAC/echo",
      "/ENV/b-mac/echo",
      "/env/b-mac;/echo",
      "/env/%62-mac/echo",
      "/env/a-mac/redirect?to=/env/b-mac/echo",
      "/env/a-mac/redirect?to=/../b-mac/echo",
      "/gate/watch/accounts?computer=a-mac&computer=b-mac",
    ]) {
      const response = await get(url, a);
      const location = response.headers.get("location");
      expect([url, location?.startsWith("/env/a-mac/") ?? true]).toEqual([url, true]);
      expect([url, await response.text()]).not.toEqual([url, expect.stringContaining("token-b")]);
      expect([url, await askedOfB()]).toEqual([url, []]);
    }
  });
});

describe("test 4: a chat or file of B's", () => {
  it("is not found by its id on A's computer", async () => {
    const [a, b] = [await browser(A), await browser(B)];
    const chat = (at: string) => `/gate/watch/thread?computer=${at}&thread=chat-token-b`;
    expect(await answer(await get(chat("a-mac"), a))).toEqual([404, '{"error":"not_found"}']);
    const path = "api/orchestration/threads/chat-token-b/bounded";
    expect((await get(`/env/a-mac/${path}`, a)).status).toBe(404);
    expect(await askedOfB()).toEqual([]);
    // The id is a real one: B finds it.
    expect((await get(chat("b-mac"), b)).status).toBe(200);
    await askedOfB();
  });

  it("is refused by its signed link, on either computer", async () => {
    const [a, b] = [await browser(A), await browser(B)];
    const link = (at: string) => `/env/${at}/api/assets/signed-token-b/note.txt`;
    expect(await answer(await get(link("b-mac"), a))).toEqual(UNKNOWN);
    expect((await get(link("a-mac"), a)).status).toBe(403);
    expect(await askedOfB()).toEqual([]);
    expect(await answer(await get(link("b-mac"), b))).toEqual([200, "note of token-b"]);
    await askedOfB();
  });
});

describe("test 5: codes", () => {
  it("give the session of the person who was signed in when they were made", async () => {
    const [a, b] = [await browser(A), await browser(B)];
    // Whoever uses them, and whoever that was signed in as before.
    const connect = await approved(a, A);
    const finished = await call("POST", "/gate/app/connect/finish", b, connect);
    expect(await emailOf(cookieOf(finished))).toBe(A);
    const again = await browser(B);
    const traded = await call("POST", "/gate/app/session", again, await appCode(A));
    expect(await emailOf(cookieOf(traded))).toBe(A);
  });

  it("are not made with another person's Google sign-in, or approved from their browser", async () => {
    const [a, b] = [await browser(A), await browser(B)];
    const body = { idToken: await idToken({ email: B }) };
    expect(await answer(await post("/gate/devices/code", a, body))).toEqual(REFUSED);
    // The other email of the same person is fine, as it always was.
    expect((await phone(a, A_TWO)).length).toBeGreaterThan(0);

    const { verifier, challenge } = await pkce();
    const made = await post("/gate/devices/code", a, { idToken: await idToken({ email: A }) });
    const { code } = (await made.json()) as { code: string };
    const claimed = await post("/gate/app/connect", "", { code, challenge, name: "Phone" });
    const { number } = (await claimed.json()) as { number: string };
    expect(await answer(await post("/gate/devices/approve", b, { number }))).toEqual(REFUSED);
    expect((await post("/gate/app/connect/finish", "", { code, verifier })).status).toBe(202);
  });

  it("stop working when they are no longer of the browser's person", async () => {
    const code = await approved(await browser(A), A);
    await control("rename-connects", B);
    expect(await answer(await post("/gate/app/connect/finish", "", code))).toEqual(REFUSED);
  });

  it("sign a watch in as its phone's person only, whatever the phone asks", async () => {
    const aPhone = await phone(await browser(A), A);
    const code = await watchCode(aPhone, { email: B, parent: await hashOf(await browser(B)) });
    const aWatch = cookieOf(await post("/gate/app/session", "", code));
    expect(await emailOf(aWatch)).toBe(A);
    expect((await post("/gate/signout", aPhone)).status).toBe(204);
    expect(await status(aWatch)).toBe(401);
  });
});

describe("test 6: one person's use", () => {
  it("signing out everywhere ends all of A's sessions and none of B's", async () => {
    const [a, two, b] = [await browser(A), await browser(A_TWO), await browser(B)];
    const [aPhone, bPhone] = [await phone(a, A), await phone(b, B)];
    const bWatch = await watch(bPhone);
    const [aLive, bLive] = [await open(two, "/env/a-mac/ws"), await open(b, "/env/b-mac/ws")];
    const [aCode, bCode] = [await appCode(A), await appCode(B)];
    const bConnect = await approved(b, B);

    expect((await post("/gate/signout-all", a)).status).toBe(204);
    expect(await aLive.closed).toBe(4401);
    expect([await status(a), await status(two), await status(aPhone)]).toEqual([401, 401, 401]);
    expect(await answer(await post("/gate/app/session", "", aCode))).toEqual(REFUSED);

    await works(bLive);
    expect([await status(b), await status(bPhone), await status(bWatch)]).toEqual([200, 200, 200]);
    cookieOf(await post("/gate/app/session", "", bCode));
    cookieOf(await post("/gate/app/connect/finish", "", bConnect));
    bLive.socket.close(1000);
    await askedOfB();
  });

  it("using up the voice limit leaves B's", async () => {
    const [a, b] = [await browser(A), await browser(B)];
    for (let i = 0; i < 30; i++) expect((await say(a)).status).toBe(200);
    expect((await say(a)).status).toBe(429);
    expect((await say(b)).status).toBe(200);
    // It is the person's limit, not the email's. (Signing in here clears the counts.)
    const two = await browser(A_TWO);
    for (let i = 0; i < 30; i++) expect((await say(i % 2 ? a : two)).status).toBe(200);
    expect((await say(two)).status).toBe(429);
  });

  it("using up the live connections leaves B's", async () => {
    const [a, two, b] = [await browser(A), await browser(A_TWO), await browser(B)];
    const held = [];
    for (let i = 0; i < 32; i++) held.push(await open(i % 2 ? a : two, "/env/a-mac/ws"));
    expect((await open(a, "/env/a-mac/ws")).response.status).toBe(503);
    expect((await get("/gate/watch/home", two)).status).toBe(503);
    const live = await open(b, "/env/b-mac/ws");
    await works(live);
    expect((await get("/gate/watch/home", b)).status).toBe(200);
    for (const one of [...held, live]) one.socket.close(1000);
    await askedOfB();
  });
});

describe("test 7: removing someone", () => {
  afterAll(() => deploy(BOTH));

  it("ends everything of A's for good, and B notices nothing", async () => {
    await deploy(BOTH);
    const [a, b] = [await browser(A), await browser(B)];
    const [aPhone, bPhone] = [await phone(a, A), await phone(b, B)];
    const all = [a, aPhone, await watch(aPhone), await browser(A_TWO)];
    await save(a, [row("a-mac", "one")]);
    await save(b, [row("b-mac", "two")]);
    const live = await open(a, "/env/a-mac/ws");
    await works(live);
    const codes = [await approved(a, A), await appCode(A), await watchCode(aPhone)] as const;
    const refuseAll = async () => {
      for (const cookie of all) {
        expect(await answer(await get("/gate/session", cookie))).toEqual(SIGNED_OUT);
        expect(await answer(await get("/gate/saved", cookie))).toEqual(SIGNED_OUT);
        expect((await get("/env/a-mac/echo", cookie)).status).toBe(401);
      }
      const [connect, app, forWatch] = codes;
      expect(await answer(await post("/gate/app/connect/finish", "", connect))).toEqual(REFUSED);
      for (const code of [app, forWatch])
        expect(await answer(await post("/gate/app/session", "", code))).toEqual(REFUSED);
    };
    expect(await control("stored")).toContain(A);

    await deploy(ONLY_B);
    await live.closed;
    // Before anyone asks for anything: it goes at the start, not when it is next used.
    const stored = await control("stored");
    for (const trace of [A, A_TWO, "person-a", "a-mac"]) expect(stored).not.toContain(trace);
    await refuseAll();
    const token = await idToken({ email: A });
    expect(await answer(await post("/gate/signin", "", { idToken: token }))).toEqual(REFUSED);

    expect([await status(b), await status(bPhone)]).toEqual([200, 200]);
    expect((await saved(b)).map(({ sessionId }) => sessionId)).toContain("two");
    await works(await open(b, "/env/b-mac/ws"));
    await askedOfB();

    await deploy(BOTH);
    await control("reset");
    await refuseAll();
    expect(await saved(await browser(A))).toEqual([]);
  });

  it("ends one email of A's, and the rows of a computer that has left", async () => {
    await deploy(BOTH);
    const [a, two] = [await browser(A), await browser(A_TWO)];
    await save(a, [row("a-mac", "one")]);
    await deploy({
      ...BOTH,
      people: [{ id: "person-a", emails: [A] }, ...ONLY_B.people!],
      computers: ONLY_B.computers,
    });
    expect([await status(a), await status(two)]).toEqual([200, 401]);
    expect(await control("stored")).not.toContain("a-mac");
    // Someone without a computer reaches nothing.
    expect(await (await get("/gate/computers", a)).json()).toEqual({ computers: [] });
    expect(await answer(await get("/env/b-mac/echo", a))).toEqual(UNKNOWN);
    expect(await answer(await get("/env/a-mac/echo", a))).toEqual(UNKNOWN);
  });

  it("ends what an email signed in when the email goes to someone else", async () => {
    await deploy(BOTH);
    const [a, two, b] = [await browser(A), await browser(A_TWO), await browser(B)];
    const aPhone = await phone(a, A_TWO);
    const all = [two, aPhone, await watch(aPhone)];
    const code = await appCode(A_TWO);
    await deploy({
      ...BOTH,
      people: [
        { id: "person-a", emails: [A] },
        { id: "person-b", emails: [B, A_TWO] },
      ],
    });
    for (const cookie of all)
      expect(await answer(await get("/env/b-mac/echo", cookie))).toEqual(SIGNED_OUT);
    expect(await answer(await post("/gate/app/session", "", code))).toEqual(REFUSED);
    expect([await status(a), await status(b)]).toEqual([200, 200]);
    // B, who has the email now, signs in with it.
    expect((await get("/env/b-mac/echo", await browser(A_TWO))).status).toBe(200);
    await askedOfB();
  });

  it("keeps an older gate's sessions for its one person, and for nobody else", async () => {
    const { people: _people, ...older } = BOTH;
    const old: Settings = {
      ...older,
      allowedEmails: [A, B],
      computers: BOTH.computers.map(({ owner: _owner, ...one }) => one),
    };
    await deploy(old);
    const [a, b] = [await browser(A), await browser(B)];
    // The older gate wrote no note of whose an email was.
    await control("forget-emails");
    await deploy(old);
    expect([await status(a), await status(b)]).toEqual([200, 200]);
    await control("forget-emails");
    await deploy({
      ...BOTH,
      people: [{ id: "owner", emails: [A] }, ...ONLY_B.people!],
      computers: [{ ...BOTH.computers[0]!, owner: "owner" }, ...ONLY_B.computers],
    });
    expect([await status(a), await status(b)]).toEqual([200, 401]);
  });
});

describe("what everyone shares", () => {
  it("holds at most 100 sessions of one person, and the longest unused goes first", async () => {
    const [b, first] = [await browser(B), await browser(A)];
    await control("age", "60000");
    let last = "";
    for (let i = 0; i < 100; i++) last = await browser(i % 2 ? A : A_TWO);
    expect([await status(first), await status(last), await status(b)]).toEqual([401, 200, 200]);
    const devices = (await (await get("/gate/devices", last)).json()) as unknown[];
    expect(devices).toHaveLength(100);
  });

  it("never ends the phone that signs in its watch", async () => {
    const aPhone = await phone(await browser(A), A);
    await control("age", "60000");
    // With these the person has 100, and the phone is the one unused the longest.
    for (let i = 0; i < 99; i++) await browser(A);
    expect(await status(aPhone)).toBe(200);
    const aWatch = await watch(aPhone);
    expect([await status(aPhone), await status(aWatch)]).toEqual([200, 200]);
  });

  it("takes no huge answer from a computer", async () => {
    const a = await browser(A);
    const online = async (url: string) => {
      const { computers } = (await (await get(url, a)).json()) as {
        computers: { online: boolean }[];
      };
      return computers.map((one) => one.online);
    };
    const pad = async (bytes: number) => (await get(`/env/a-mac/pad?${bytes}`, a)).text();
    await pad(1_000_000);
    expect(await online("/gate/computers")).toEqual([false]);
    // A long chat list is a normal one.
    expect(await online("/gate/watch/home")).toEqual([true]);
    await pad(17 * 1024 * 1024);
    expect(await online("/gate/watch/home")).toEqual([false]);
    await pad(0);
    expect(await online("/gate/computers")).toEqual([true]);
  });
});

describe("the saved chat list", () => {
  const ids = async (cookie: string) => (await saved(cookie)).map(({ sessionId }) => sessionId);
  async function empty() {
    const a = await browser(A);
    const rows = await saved(a);
    for (let i = 0; i < rows.length; i += 50)
      await save(
        a,
        [],
        rows.slice(i, i + 50).map(({ computer, sessionId }) => ({ computer, sessionId })),
      );
    return a;
  }

  it("answers 120 calls a minute for each person", async () => {
    const [a, two, b] = [await browser(A), await browser(A_TWO), await browser(B)];
    for (let i = 0; i < 120; i++)
      expect((await get("/gate/saved", i % 2 ? a : two)).status).toBe(200);
    expect((await get("/gate/saved", two)).status).toBe(429);
    expect((await save(a, [row("a-mac", "x")])).status).toBe(429);
    expect((await get("/gate/saved", b)).status).toBe(200);
  });

  it("gives back what was saved, the newest first, and removes", async () => {
    const a = await empty();
    const old = row("a-mac", "old", { updatedAt: "2026-12-25T10:00:00.000Z" });
    const fresh = row("a-mac", "new", { title: "", status: "failed", summary: "é".repeat(280) });
    const response = await save(a, [old, fresh]);
    expect(await answer(response)).toEqual([204, ""]);
    expect(await saved(a)).toEqual([fresh, old]);
    const later = { ...old, title: "Later", updatedAt: "2026-12-27T10:00:00.000Z" };
    await save(a, [later], [{ computer: "a-mac", sessionId: "new" }]);
    expect(await saved(a)).toEqual([later]);
  });

  it("keeps the newer chat status when an older save arrives late", async () => {
    const a = await empty();
    const ready = row("a-mac", "one", { updatedAt: "2026-12-30T10:02:00.000Z" });
    const delayed = row("a-mac", "one", { status: "working", updatedAt: "2026-12-30T10:01:00.000Z" });
    expect((await save(a, [ready])).status).toBe(204);
    expect((await save(a, [delayed])).status).toBe(204);
    expect(await saved(a)).toEqual([ready]);
  });

  it("writes nothing when one row is on a computer that is not the caller's", async () => {
    const a = await empty();
    for (const at of ["b-mac", "made-up"]) {
      expect(await answer(await save(a, [row("a-mac", "x"), row(at, "y")]))).toEqual(UNKNOWN);
      const gone = [{ computer: at, sessionId: "two" }];
      expect(await answer(await save(a, [row("a-mac", "x")], gone))).toEqual(UNKNOWN);
    }
    expect(await saved(a)).toEqual([]);
  });

  it("refuses anything but the agreed shape and size", async () => {
    const a = await empty();
    const good = row("a-mac", "x");
    const { summary: _, ...short } = good;
    for (const bad of [
      { ...good, extra: "x" },
      short,
      { ...good, title: "x".repeat(201) },
      { ...good, title: 1 },
      { ...good, status: "asleep" },
      { ...good, provider: "x".repeat(51) },
      { ...good, accountLabel: "x".repeat(101) },
      { ...good, summary: "x".repeat(281) },
      { ...good, updatedAt: "yesterday" },
      { ...good, updatedAt: "2026-13-45T10:00:00.000Z" },
      { ...good, sessionId: "a b" },
      { ...good, computer: null },
      null,
      "x",
    ])
      expect([bad, (await save(a, [good, bad])).status]).toEqual([bad, 400]);
    const many = Array.from({ length: 50 }, (_, i) => row("a-mac", `s${i}`));
    const one = [{ computer: "a-mac", sessionId: "x" }];
    expect((await save(a, many, one)).status).toBe(400);
    expect((await save(a, [], [{ ...one[0], title: "x" }])).status).toBe(400);
    for (const body of ["{", "null", "[]", '{"upsert":{}}', '{"rows":[]}', " ".repeat(131_073)])
      expect((await post("/gate/saved", a, body)).status).toBe(400);
    expect(await saved(a)).toEqual([]);
    expect((await save(a, many)).status).toBe(204);
  });

  it("follows the rules of the other calls", async () => {
    const a = await empty();
    expect(await answer(await get("/gate/saved"))).toEqual(SIGNED_OUT);
    expect(await answer(await save("", []))).toEqual(SIGNED_OUT);
    const body = { upsert: [row("a-mac", "x")], remove: [] };
    const from: Headers[] = [
      { origin: "https://evil.example" },
      { "sec-fetch-site": "cross-site" },
    ];
    for (const headers of from)
      expect((await call("POST", "/gate/saved", a, body, headers)).status).toBe(403);
    expect((await call("DELETE", "/gate/saved", a)).status).toBe(404);
    expect(await saved(a)).toEqual([]);
  });

  it("lists 1000 rows and keeps 5000, and the oldest go first", async () => {
    const [a, b] = [await empty(), await browser(B)];
    await save(b, [row("b-mac", "ancient", { updatedAt: "2020-01-01T00:00:00.000Z" })]);
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
    for (let from = 0; from < 5050; from += 50) {
      const rows = Array.from({ length: 50 }, (_, i) =>
        row("a-mac", `n${from + i}`, { updatedAt: at(from + i) }),
      );
      expect((await save(a, rows)).status).toBe(204);
    }
    const listed = await ids(a);
    expect([listed.length, listed[0], listed.at(-1)]).toEqual([1000, "n5049", "n4050"]);
    const stored = await control("stored");
    expect(stored.match(/"session":"n\d+"/g)).toHaveLength(5000);
    expect(stored).not.toContain('"session":"n49"');
    expect(stored).toContain('"session":"n50"');
    // A new row trims, which reads them all. A change to a row that is there must not.
    expect(Number(await control("saved-reads"))).toBeGreaterThan(5000);
    expect((await save(a, [row("a-mac", "n5049", { updatedAt: at(5049) })])).status).toBe(204);
    expect(Number(await control("saved-reads"))).toBeLessThan(20);
    expect(await ids(b)).toContain("ancient");
  });
});
