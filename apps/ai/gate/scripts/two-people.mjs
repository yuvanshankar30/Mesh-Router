// Test 10 of docs/guides/people-design.md: tests 1, 2 and 7 with two people, against real servers.
//   node scripts/two-people.mjs                      a local gate and two local servers, all made up
//   node scripts/two-people.mjs --site URL           tests 1 and 2 on the test copy
//   node scripts/two-people.mjs --site URL --after-removal
//                                                    test 7, once person A was taken out and deployed
// --site takes the two browsers' session cookie values from MR_COOKIE_A and MR_COOKIE_B, and only
// the address in apps/ai/settings.test.json. Prints what passed and counts, never what was answered.
import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { mkdirSync, readFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import { loadSettings } from "./settings.mjs";

const { OLD_WELL_KNOWN } = parseEnv(
  readFileSync(new URL("../../ops/old-names.env", import.meta.url), "utf8"),
);

const { values: flags } = parseArgs({
  options: { site: { type: "string" }, "after-removal": { type: "boolean", default: false } },
});

let failures = 0;
/** One test: every check it makes is counted, and a failed one is named. */
async function test(name, run) {
  let count = 0;
  const failed = [];
  const check = (label, ok) => {
    count += 1;
    if (!ok) failed.push(label);
  };
  try {
    await run(check);
  } catch (error) {
    check(`stopped: ${error.message}`, false);
  }
  if (failed.length === 0) return console.log(`PASS ${name}: ${count} checks`);
  failures += 1;
  console.log(`FAIL ${name}: ${failed.length} of ${count} checks failed`);
  for (const label of failed) console.log(`  ${label}`);
}

/** Calls the gate as a browser does. `body` is JSON unless it is already text. */
function caller(origin) {
  return async (method, url, cookie = "", body, headers = {}) => {
    const response = await fetch(origin + url, {
      method,
      redirect: "manual",
      headers: { origin, "content-type": "application/json", cookie, ...headers },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not every answer is JSON.
    }
    const set = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    return { status: response.status, text, json, cookie: set };
  };
}

/** What a WebSocket to `url` is answered before it opens, which `fetch` cannot ask. */
function upgrade(origin, url, cookie) {
  const send = origin.startsWith("https:") ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const asked = send(origin + url, {
      headers: {
        origin,
        cookie,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": randomBytes(16).toString("base64"),
      },
    });
    asked.setTimeout(30_000, () => asked.destroy(new Error("No answer to a WebSocket")));
    asked.on("error", reject);
    asked.on("upgrade", (_response, socket) => {
      socket.destroy();
      resolve("101");
    });
    asked.on("response", (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve(`${response.statusCode} ${text}`));
    });
    asked.end();
  });
}

const row = (computer, sessionId) => ({
  sessionId,
  computer,
  title: "two-people check",
  status: "ready",
  provider: "claudeAgent",
  accountLabel: "Check",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  summary: "",
});

const ids = (list) => (list ?? []).map(({ id }) => id);

/** Test 1: what each person lists is their own. `A` and `B` hold the cookies of their devices. */
async function lists(call, check, A, B) {
  const own = async (person) => {
    const answer = await call("GET", "/gate/computers", person.cookies[0]);
    return ids(answer.json?.computers);
  };
  const [ofA, ofB] = [await own(A), await own(B)];
  check("A has a computer", ofA.length > 0);
  check("B has a computer", ofB.length > 0);
  check("no computer is on both lists", !ofA.some((id) => ofB.includes(id)));
  const made = [
    [A, ofA[0], `check-${randomBytes(6).toString("hex")}`],
    [B, ofB[0], `check-${randomBytes(6).toString("hex")}`],
  ];
  try {
    for (const [person, computer, sessionId] of made) {
      const saved = await call("POST", "/gate/saved", person.cookies[0], {
        upsert: [row(computer, sessionId)],
        remove: [],
      });
      check(`${person.name} saves a row of their own`, saved.status === 204);
    }
    for (const [person, mine, theirs, mineRow, theirRow] of [
      [A, ofA, ofB, made[0][2], made[1][2]],
      [B, ofB, ofA, made[1][2], made[0][2]],
    ])
      for (const [index, cookie] of person.cookies.entries()) {
        const at = `${person.name}'s device ${index + 1}`;
        const computers = await call("GET", "/gate/computers", cookie);
        const listed = ids(computers.json?.computers);
        check(`${at}: computer list`, listed.join() === mine.join());
        const home = await call("GET", "/gate/watch/home", cookie);
        const watched = ids(home.json?.computers);
        check(
          `${at}: watch list`,
          home.status === 200 && !watched.some((id) => theirs.includes(id)),
        );
        const saved = await call("GET", "/gate/saved", cookie);
        const rows = saved.json?.rows ?? [];
        check(
          `${at}: has their saved row`,
          rows.some((r) => r.sessionId === mineRow),
        );
        check(
          `${at}: has none of the other's`,
          !rows.some((r) => r.sessionId === theirRow || theirs.includes(r.computer)),
        );
      }
  } finally {
    for (const [person, computer, sessionId] of made)
      await call("POST", "/gate/saved", person.cookies[0], {
        upsert: [],
        remove: [{ computer, sessionId }],
      });
  }
}

/** Test 2: asking for B's computer is answered like asking for a made-up name. */
async function others(origin, call, check, A, B) {
  const theirs = ids((await call("GET", "/gate/computers", B.cookies[0])).json?.computers);
  check("B has a computer", theirs.length > 0);
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const message = { id, text: "Hi", thread: "no-such-chat" };
  const calls = (at) => [
    ["GET", `/env/${at}`],
    ["GET", `/env/${at}${OLD_WELL_KNOWN}environment`],
    ["HEAD", `/env/${at}/api/auth/session`],
    ["POST", `/env/${at}/oauth/token`, {}],
    ["PUT", `/env/${at}/api/files/note.txt`, "x".repeat(100_000)],
    ["DELETE", `/env/${at}/api/auth/session`],
    ["GET", `/env/${at}/api/assets/no-such-token/note.txt`],
    ["GET", `/env/${at}/a%2fb`],
    ["GET", `/gate/watch/thread?computer=${at}&thread=no-such-chat`],
    ["GET", `/gate/watch/accounts?computer=${at}`],
    ["POST", "/gate/watch/send", { computer: at, ...message }],
    ["POST", "/gate/watch/stop", { computer: at, thread: "no-such-chat", run: "run:1" }],
    ["POST", "/gate/watch/stop-agents", { computer: at, thread: "no-such-chat" }],
    ["POST", "/gate/saved", { upsert: [row(at, "check-other")], remove: [] }],
    ["POST", "/gate/saved", { upsert: [], remove: [{ computer: at, sessionId: "check-other" }] }],
  ];
  for (const cookie of A.cookies)
    for (const computer of theirs) {
      const made = calls("made-up");
      for (const [index, [method, url, body]] of calls(computer).entries()) {
        const found = await call(method, url, cookie, body);
        const [, other, same] = made[index];
        const unknown = await call(method, other, cookie, same);
        const label = `${method} ${url.replace(computer, "B's computer")}`;
        check(label, found.status === 404 && unknown.status === 404 && found.text === unknown.text);
      }
      for (const url of ["ws", "api/preview-stream/ws", "api/preview/tunnel?port=1"]) {
        const found = await upgrade(origin, `/env/${computer}/${url}`, cookie);
        const unknown = await upgrade(origin, `/env/made-up/${url}`, cookie);
        check(`live connection ${url}`, found.startsWith("404 ") && found === unknown);
      }
    }
}

/** Every way in of a removed person answers as signed out. */
async function refusesAll(call, check, person, computer, when) {
  for (const [index, cookie] of person.cookies.entries())
    for (const url of ["/gate/session", "/gate/saved", "/gate/computers", `/env/${computer}/ws`]) {
      const { status, json } = await call("GET", url, cookie);
      const label = url.startsWith("/env/") ? "their computer" : url;
      check(
        `${when}: A's device ${index + 1}, ${label}`,
        status === 401 && json?.error === "signed_out",
      );
    }
}

async function onTheSite() {
  const testCopy = loadSettings(
    fileURLToPath(new URL("../../settings.test.json", import.meta.url)),
  );
  const origin = new URL(flags.site).origin;
  if (origin !== testCopy.origin)
    throw new Error("--site is not the address in the test settings file. Nothing was sent.");
  const person = (name, variable) => {
    const value = process.env[variable];
    if (!value) throw new Error(`Set ${variable} to the value of the session cookie of ${name}.`);
    return { name, cookies: [value.includes("=") ? value : `__Host-mr_session=${value}`] };
  };
  const [A, B] = [person("A", "MR_COOKIE_A"), person("B", "MR_COOKIE_B")];
  const call = caller(origin);
  if (flags["after-removal"]) {
    await test("test 7 (removing someone)", async (check) => {
      await refusesAll(call, check, A, "removed", "after the removal");
      const session = await call("GET", "/gate/session", B.cookies[0]);
      check("B is still signed in", session.status === 200);
      const computers = await call("GET", "/gate/computers", B.cookies[0]);
      check("B still has a computer", (computers.json?.computers?.length ?? 0) > 0);
    });
    return;
  }
  const emails = [];
  for (const { name, cookies } of [A, B]) {
    const session = await call("GET", "/gate/session", cookies[0]);
    if (session.status !== 200) throw new Error(`The cookie of ${name} is not signed in.`);
    emails.push(session.json.email);
  }
  if (emails[0] === emails[1]) throw new Error("Both cookies are the same account.");
  await test("test 1 (lists)", (check) => lists(call, check, A, B));
  await test("test 2 (another person's computer)", (check) => others(origin, call, check, A, B));
}

/** Passes on to `port` and counts what the gate sends it. */
async function counted(port, cleanups) {
  const seen = { bytes: 0 };
  const open = new Set();
  const server = createServer((near) => {
    const far = connect(port, "127.0.0.1");
    open.add(near).add(far);
    near.on("data", (chunk) => {
      seen.bytes += chunk.length;
      far.write(chunk);
    });
    far.pipe(near);
    near.on("error", () => far.destroy());
    far.on("error", () => near.destroy());
    near.on("close", () => far.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    for (const socket of open) socket.destroy();
    server.close();
  });
  return { port: server.address().port, seen };
}

async function locally() {
  const scripts = "../../meshrouter/scripts/metrics/gate";
  const { cleanups, createComputer, say, stop } = await import(`${scripts}/computer.ts`);
  const { startGate } = await import(`${scripts}/local-gate.ts`);
  process.once("SIGINT", () => void stop().then(() => process.exit(130)));

  const firebase = {
    projectId: "demo-meshrouter",
    apiKey: "demo-api-key",
    authDomain: "demo-meshrouter.firebaseapp.com",
  };
  // Not example.com: the settings check refuses that one as never filled in.
  const EMAIL = { A: "a@example.net", B: "b@example.net" };
  const BOTH = {
    origin: "https://local.example.net",
    workerName: "meshrouter-gate-dev",
    firebase,
    people: [
      { id: "person-a", emails: [EMAIL.A] },
      { id: "person-b", emails: [EMAIL.B] },
    ],
    computers: [
      { id: "a-mac", label: "Computer of A", owner: "person-a", vpcServiceId: "local-a" },
      { id: "b-mac", label: "Computer of B", owner: "person-b", vpcServiceId: "local-b" },
    ],
  };
  const ONLY_B = { ...BOTH, people: [BOTH.people[1]], computers: [BOTH.computers[1]] };

  try {
    say("starting two servers and the gate...");
    const servers = await Promise.all(
      ["a", "b"].map(async (name) => {
        const computer = createComputer(`meshrouter-people-${name}-`);
        mkdirSync(path.join(computer.base, "userdata"), { recursive: true });
        computer.writeSettings();
        const server = await computer.startServer();
        const issued = await computer.meshrouter(
          "auth",
          "session",
          "issue",
          "--label",
          "gate",
          "--ttl",
          "1h",
          "--token-only",
        );
        return {
          home: computer.home,
          token: issued.stdout.trim(),
          ...(await counted(server.port, cleanups)),
        };
      }),
    );
    const assets = path.join(servers[0].home, "no-pages");
    mkdirSync(assets);
    let deploy;
    const port = await startGate(servers[0].port, servers[0].token, assets, {
      settings: BOTH,
      bindings: {
        DEV_COMPUTER_A_MAC: `http://127.0.0.1:${servers[0].port}`,
        DEV_COMPUTER_B_MAC: `http://127.0.0.1:${servers[1].port}`,
        MESH_TOKEN_A_MAC: servers[0].token,
        MESH_TOKEN_B_MAC: servers[1].token,
      },
      onStart: (again) => (deploy = again),
    });
    const origin = `http://127.0.0.1:${port}`;
    const call = caller(origin);

    /** The dev gate takes unsigned Google tokens for a "demo-" project. */
    const idToken = (email) => {
      const now = Math.floor(Date.now() / 1000);
      const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
      return `${part({ alg: "none" })}.${part({
        iss: `https://securetoken.google.com/${firebase.projectId}`,
        aud: firebase.projectId,
        sub: email,
        iat: now,
        exp: now + 3600,
        auth_time: now,
        email,
        email_verified: true,
        firebase: { sign_in_provider: "google.com" },
      })}.`;
    };
    const signedIn = (answer) => {
      if (answer.status !== 204) throw new Error(`A sign-in answered ${answer.status}`);
      return answer.cookie;
    };
    const browser = async (email) =>
      signedIn(await call("POST", "/gate/signin", "", { idToken: idToken(email) }));
    const pkce = () => {
      const verifier = randomBytes(32).toString("base64url");
      return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
    };
    /** A code of a browser that a phone has claimed and the browser has approved. */
    const approved = async (cookie, email) => {
      const { verifier, challenge } = pkce();
      const made = await call("POST", "/gate/devices/code", cookie, { idToken: idToken(email) });
      const code = made.json?.code;
      const claimed = await call("POST", "/gate/app/connect", "", {
        code,
        challenge,
        name: "Phone",
      });
      await call("POST", "/gate/devices/approve", cookie, { number: claimed.json?.number });
      return { code, verifier };
    };
    const watchCode = async (cookie) => {
      const { verifier, challenge } = pkce();
      const made = await call("POST", "/gate/app/watch", cookie, { challenge });
      return { code: made.json?.code, verifier };
    };

    const a = await browser(EMAIL.A);
    const aPhone = signedIn(
      await call("POST", "/gate/app/connect/finish", "", await approved(a, EMAIL.A)),
    );
    const aWatch = signedIn(await call("POST", "/gate/app/session", "", await watchCode(aPhone)));
    const A = { name: "A", cookies: [a, aPhone, aWatch] };
    const B = { name: "B", cookies: [await browser(EMAIL.B)] };

    await test("test 1 (lists)", (check) => lists(call, check, A, B));
    await test("test 2 (another person's computer)", async (check) => {
      // B's own list, read once before the count, asks B's computer.
      await call("GET", "/gate/computers", B.cookies[0]);
      const before = servers[1].seen.bytes;
      let asked = 0;
      const counting = async (method, url, cookie, body) => {
        const from = servers[1].seen.bytes;
        const answer = await call(method, url, cookie, body);
        if (cookie === B.cookies[0]) asked += servers[1].seen.bytes - from;
        return answer;
      };
      await others(origin, counting, check, A, B);
      check("B's computer got nothing from A", servers[1].seen.bytes - before === asked);
    });

    await test("test 7 (removing someone)", async (check) => {
      const live = async (computer, cookie) => {
        // The server refuses a socket that does not name the protocol it speaks
        // (ORCHESTRATION_PROTOCOL_VERSION in the contracts).
        const at = `${origin.replace("http", "ws")}/env/${computer}/ws?orchestrationProtocol=2`;
        const socket = new WebSocket(at, {
          headers: { origin, cookie },
        });
        await new Promise((resolve, reject) => {
          socket.addEventListener("open", resolve);
          socket.addEventListener("error", () =>
            reject(new Error("A live connection did not open")),
          );
        });
        return socket;
      };
      const socket = await live("a-mac", a);
      let closedWith = null;
      socket.addEventListener("close", (event) => (closedWith = event.code));
      const connectCode = await approved(a, EMAIL.A);
      const { verifier, challenge } = pkce();
      const made = await call("POST", "/gate/app/code", "", {
        idToken: idToken(EMAIL.A),
        challenge,
      });
      const appCode = { code: made.json?.code, verifier };
      const forWatch = await watchCode(aPhone);
      check("A has unused codes", Boolean(connectCode.code && appCode.code && forWatch.code));
      await call("POST", "/gate/saved", a, { upsert: [row("a-mac", "check-removed")], remove: [] });

      await deploy(ONLY_B);
      for (let tries = 0; tries < 400 && closedWith === null; tries++)
        await new Promise((resolve) => setTimeout(resolve, 25));
      check("A's live connection closed", closedWith !== null);
      socket.close();
      // A deploy restarts the gate, which closes every live connection, B's too. What B must not
      // notice is anything more: the app connects again by itself, with the same sign-in.
      const other = await live("b-mac", B.cookies[0]).catch(() => null);
      check("B's live connection opens again without a sign-in", other !== null);
      other?.close();
      await refusesAll(call, check, A, "a-mac", "after the removal");
      const finished = await call("POST", "/gate/app/connect/finish", "", connectCode);
      check("A's approved code is refused", finished.status === 403);
      for (const [label, code] of [
        ["phone", appCode],
        ["watch", forWatch],
      ]) {
        const answer = await call("POST", "/gate/app/session", "", code);
        check(`A's ${label} code is refused`, answer.status === 403);
      }
      const again = await call("POST", "/gate/signin", "", { idToken: idToken(EMAIL.A) });
      check("A can't sign in", again.status === 403);
      const session = await call("GET", "/gate/session", B.cookies[0]);
      check("B is still signed in", session.status === 200);
      const computers = await call("GET", "/gate/computers", B.cookies[0]);
      check("B's computer is still on", computers.json?.computers?.[0]?.online === true);

      await deploy(BOTH);
      await refusesAll(call, check, A, "a-mac", "added again");
      const fresh = await call("GET", "/gate/saved", await browser(EMAIL.A));
      check("added again: A's saved rows are gone", fresh.json?.rows?.length === 0);
    });
  } finally {
    await stop();
  }
}

if (flags.site) await onTheSite();
else if (flags["after-removal"]) throw new Error("--after-removal needs --site.");
else await locally();
process.exitCode = failures === 0 ? 0 : 1;
