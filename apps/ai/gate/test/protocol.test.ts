// The whole sign-in, with the code each side really runs: the iPhone's own connecting code and the
// website's own Devices calls, against the gate. A route, status or field that only one side
// changes fails here.
import { fileURLToPath } from "node:url";
import type { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureAssets, idToken, ORIGIN, startGate } from "./harness.ts";

// The apps' packages are not installed for the gate's checks, so TypeScript must not follow these.
const load = (path: string) =>
  import(fileURLToPath(new URL(`../../meshrouter/apps/${path}`, import.meta.url)));

type Send = (path: string, body: Record<string, string>) => Promise<Response>;
interface PhoneCode {
  connectWithCode(
    text: string,
    options: { signal: AbortSignal; onNumber: (number: string) => void },
    phone: {
      send: Send;
      newSecret: () => Promise<{ verifier: string; challenge: string }>;
      name: string;
      signedIn: () => Promise<boolean>;
    },
  ): Promise<string | null>;
}
interface SignedOut {
  noticeSignedOut(
    body: unknown,
    phone: { forget: () => Promise<void>; signOut: () => void },
  ): Promise<void>;
}
interface Row {
  id: string;
  name: string | null;
  current: boolean;
  watch: boolean;
}
interface Site {
  readDevices(): Promise<{ state: string; devices?: Row[] }>;
  removeDevice(id: string): Promise<boolean>;
}

let mf: Miniflare;
let phoneCode: PhoneCode;
let signedOut: SignedOut;
let site: Site;

beforeAll(async () => {
  mf = await startGate({ assetsDir: (await fixtureAssets()).out });
  phoneCode = (await load("mobile/src/gate/connectCode.ts")) as PhoneCode;
  signedOut = (await load("mobile/src/gate/signedOut.ts")) as SignedOut;
  site = (await load("web/src/gate/devices.ts")) as Site;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await mf?.dispose();
});
beforeEach(() => control("reset"));

async function control(action: string, value: string | number = "") {
  await (await mf.dispatchFetch(`${ORIGIN}/__test/${action}?value=${value}`)).text();
}

/** One browser or app: it keeps the gate's cookie, as each of them does. */
class Client {
  cookie = "";
  constructor(readonly web = false) {}
  async send(path: string, init: { method?: string; body?: string } = {}): Promise<Response> {
    const response = await mf.dispatchFetch(ORIGIN + path, {
      ...init,
      redirect: "manual",
      headers: {
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(init.method === "POST" || !this.web ? { origin: ORIGIN } : {}),
        ...(this.web ? { "sec-fetch-site": "same-origin" } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
    });
    const set = response.headers.get("set-cookie");
    if (set) this.cookie = /Max-Age=0\b/.test(set) ? "" : (set.split(";")[0] ?? "");
    return response as unknown as Response;
  }
  post = (path: string, body: Record<string, string> = {}) =>
    this.send(path, { method: "POST", body: JSON.stringify(body) });
  status = async () => (await this.send("/gate/session")).status;
}

async function website() {
  await control("reset");
  const browser = new Client(true);
  expect((await browser.post("/gate/signin", { idToken: await idToken() })).status).toBe(204);
  return browser;
}
/** What the page at /signin/connect does, up to the QR code. */
async function makeCode(browser: Client) {
  const response = await browser.post("/gate/devices/code", { idToken: await idToken() });
  expect(response.status).toBe(200);
  return `MR-${((await response.json()) as { code: string }).code}`;
}
const codeState = async (browser: Client) =>
  (await (await browser.send("/gate/devices/code")).json()) as {
    state: string;
    name: string | null;
    number: string | null;
  };

async function pkce() {
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: Buffer.from(hash).toString("base64url") };
}

/** Starts the iPhone's own code. `number` settles once the phone shows it, or has given up. */
function connect(phone: Client, text: string, name = "iPhone 17 Pro") {
  const stop = new AbortController();
  let show: (number: string | null) => void = () => {};
  const number = new Promise<string | null>((resolve) => {
    show = resolve;
  });
  const result = phoneCode
    .connectWithCode(
      text,
      { signal: stop.signal, onNumber: show },
      {
        send: (path, body) => phone.post(`/gate/${path}`, body),
        newSecret: pkce,
        name,
        signedIn: async () => (await phone.status()) === 200,
      },
    )
    .finally(() => show(null));
  return { number, result, cancel: () => stop.abort() };
}
const approve = (browser: Client, number: string | null) =>
  browser.post("/gate/devices/approve", { number: number ?? "" });

async function connected(browser: Client) {
  const phone = new Client();
  const attempt = connect(phone, await makeCode(browser));
  expect((await approve(browser, await attempt.number)).status).toBe(204);
  expect(await attempt.result).toBeNull();
  return phone;
}

/** Runs the website's own code as this browser. */
async function as<T>(browser: Client, work: () => Promise<T>): Promise<T> {
  vi.stubGlobal("fetch", (path: string, init?: { method?: string; body?: string }) =>
    browser.send(path, { method: init?.method, body: init?.body }),
  );
  try {
    return await work();
  } finally {
    vi.unstubAllGlobals();
  }
}
const devices = async (browser: Client) => {
  const list = await as(browser, () => site.readDevices());
  expect(list.state).toBe("ok");
  return list.devices ?? [];
};

/** What the phone does with the gate's answer to its old session. */
async function hears(phone: Client) {
  const response = await phone.send("/gate/session");
  expect(response.status).toBe(401);
  const did: string[] = [];
  await signedOut.noticeSignedOut(await response.json(), {
    forget: async () => void did.push("deleted its chats"),
    signOut: () => void did.push("signed out"),
  });
  return did;
}

async function watchOf(phone: Client) {
  const watch = new Client();
  const { verifier, challenge } = await pkce();
  const vouched = await phone.post("/gate/app/watch", { challenge });
  expect(vouched.status).toBe(200);
  const { code } = (await vouched.json()) as { code: string };
  expect((await watch.post("/gate/app/session", { code, verifier })).status).toBe(204);
  return watch;
}

describe("signing in with a code from the website", () => {
  it("makes, claims, approves, finishes, uses, lists and removes", async () => {
    const browser = await website();
    expect((await codeState(browser)).state).toBe("none");
    const text = await makeCode(browser);
    expect((await codeState(browser)).state).toBe("open");

    const phone = new Client();
    const attempt = connect(phone, text);
    const number = await attempt.number;
    expect(number).toMatch(/^\d{4}$/);
    expect(await codeState(browser)).toEqual({ state: "waiting", name: "iPhone 17 Pro", number });
    expect(phone.cookie).toBe("");
    expect((await approve(browser, number)).status).toBe(204);
    expect((await codeState(browser)).state).toBe("approved");
    expect(await attempt.result).toBeNull();
    expect(phone.cookie).toMatch(/^__Host-mr_session=/);
    expect((await codeState(browser)).state).toBe("none");

    // Through the gate to the computer, and the watch behind the phone.
    expect((await phone.send("/env/pc/api/auth/session")).status).toBe(200);
    const watch = await watchOf(phone);
    expect((await watch.send("/gate/watch/home")).status).toBe(200);

    const rows = await devices(browser);
    expect(rows.find((row) => row.current)?.name).toBeNull();
    const mine = rows.find((row) => row.name === "iPhone 17 Pro");
    expect(mine).toMatchObject({ current: false, watch: true });
    // The Mac app shows the website with a device's session, which may not manage devices.
    expect((await as(phone, () => site.readDevices())).state).toBe("websiteOnly");

    // Removed while its live connection is open.
    const { webSocket } = await mf.dispatchFetch(`${ORIGIN}/env/pc/ws`, {
      headers: { upgrade: "websocket", origin: ORIGIN, cookie: phone.cookie },
    });
    if (!webSocket) throw new Error("no socket");
    const closed = new Promise<number>((resolve) =>
      webSocket.addEventListener("close", (event) => resolve(event.code)),
    );
    webSocket.accept();
    expect(await as(browser, () => site.removeDevice(mine?.id ?? ""))).toBe(true);
    expect(await closed).toBe(4401);
    expect(await hears(phone)).toEqual(["deleted its chats", "signed out"]);
    expect(await watch.status()).toBe(401);
    expect((await devices(browser)).map((row) => row.current)).toContain(true);
    expect((await devices(browser)).some((row) => row.id === mine?.id)).toBe(false);
  });

  it("refuses a second phone, a wrong number, and a code used again", async () => {
    const browser = await website();
    const text = await makeCode(browser);
    const phone = new Client();
    const attempt = connect(phone, text);
    const number = await attempt.number;

    expect(await connect(new Client(), text).result).toBe("badCode");
    const wrong = String((Number(number) + 1) % 10_000).padStart(4, "0");
    expect((await approve(browser, wrong)).status).toBe(403);
    expect((await codeState(browser)).state).toBe("waiting");

    expect((await approve(browser, number)).status).toBe(204);
    expect(await attempt.result).toBeNull();
    expect(await connect(new Client(), text).result).toBe("badCode");
    expect(await phone.status()).toBe(200);
  });

  it("refuses a code that is too old, before and after it was claimed", async () => {
    const browser = await website();
    const old = await makeCode(browser);
    await control("age-connects", 5 * 60_000);
    expect(await connect(new Client(), old).result).toBe("badCode");

    const phone = new Client();
    const attempt = connect(phone, await makeCode(browser));
    const number = await attempt.number;
    await control("age-connects", 5 * 60_000);
    expect((await approve(browser, number)).status).toBe(403);
    expect(await attempt.result).toBe("badCode");
    expect(phone.cookie).toBe("");
  });

  it("stops when the person cancels, and asks nothing for another text", async () => {
    const browser = await website();
    const phone = new Client();
    const attempt = connect(phone, await makeCode(browser));
    await attempt.number;
    attempt.cancel();
    expect(await attempt.result).toBeNull();
    expect(phone.cookie).toBe("");
    expect(await connect(phone, "https://meshrouter.example.com").result).toBe("notCode");
  });

  it("signs out everywhere: devices delete their chats, a device whose time was up does not", async () => {
    const early = await connected(await website());
    await control("age", 14 * 24 * 3600_000);
    const browser = await website();
    const phone = await connected(browser);
    const waiting = connect(new Client(), await makeCode(browser));
    const number = await waiting.number;
    expect((await approve(browser, number)).status).toBe(204);
    expect((await browser.post("/gate/signout-all")).status).toBe(204);

    expect(await waiting.result).toBe("badCode");
    expect(await hears(phone)).toEqual(["deleted its chats", "signed out"]);
    expect(await hears(early)).toEqual(["signed out"]);
    expect(await browser.status()).toBe(401);
  });

  it("still lets an app from before codes sign in, with its watch", async () => {
    const { verifier, challenge } = await pkce();
    const sheet = new Client(true);
    expect((await sheet.send(`/signin/app?challenge=${challenge}`)).status).toBe(200);
    const made = await sheet.post("/gate/app/code", { idToken: await idToken(), challenge });
    expect(made.status).toBe(200);
    const { code } = (await made.json()) as { code: string };
    const app = new Client();
    expect((await app.post("/gate/app/session", { code, verifier })).status).toBe(204);
    expect((await app.send("/env/pc/api/auth/session")).status).toBe(200);
    const watch = await watchOf(app);
    expect(await watch.status()).toBe(200);

    // It has no name, and goes like any other.
    const browser = await website();
    const [row] = (await devices(browser)).filter((one) => one.watch);
    expect(row).toMatchObject({ name: null, current: false });
    expect(await as(browser, () => site.removeDevice(row?.id ?? ""))).toBe(true);
    expect(await app.status()).toBe(401);
    expect(await watch.status()).toBe(401);
  });
});
