// oxlint-disable effecttsgo/node-builtin-import -- runs the real server and web dev server as separate processes
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { chromium } from "playwright-core";
import { expect, it, onTestFinished } from "vite-plus/test";

const serverDir = NodePath.resolve(import.meta.dirname, "..");
const webDir = NodePath.resolve(serverDir, "../web");
const T3_CODE = /\bt3\.(?:codes|chat|gg|tools)\b|t3tools|pingdotgg|\/t3(?:@|\/|$)/i;
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|::1|\[::1\]|0\.0\.0\.0|::)$/;

// Loaded into every Node process of the start: writes down each address outside this computer and
// refuses the connection.
const RECORDER = `
import NodeDns from "node:dns";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
const loopback = ${LOOPBACK};
const record = (address) => NodeFS.appendFileSync(process.env.OUTGOING_LOG, address + "\\n");
const refuse = (address) => {
  record(address);
  return Object.assign(new Error("No network in this test: " + address), { code: "ENETUNREACH" });
};
const fetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (/^https?:$/.test(url.protocol) && !loopback.test(url.hostname)) throw refuse(url.href);
  return fetch(input, init);
};
const connect = NodeNet.Socket.prototype.connect;
NodeNet.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = typeof first === "object" ? first : { port: first, host: args[1] };
  const host = typeof options.host === "string" ? options.host : "localhost";
  if (!options.path && !loopback.test(host)) {
    const error = refuse(host + ":" + options.port);
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return connect.apply(this, args);
};
for (const api of [NodeDns, NodeDns.promises]) {
  const lookup = api.lookup;
  api.lookup = (host, ...rest) => {
    if (!loopback.test(host) && !NodeNet.isIP(host)) record(host);
    return lookup(host, ...rest);
  };
}
`;

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => resolve(port));
    });
  });

it("a clean start of server and web contacts no T3 Code service", async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "meshrouter-clean-start-"));
  const log = NodePath.join(dir, "outgoing.log");
  const recorder = NodePath.join(dir, "recorder.mjs");
  const bin = NodePath.join(dir, "bin");
  NodeFS.writeFileSync(log, "");
  NodeFS.writeFileSync(recorder, RECORDER);
  // No agent CLI of this computer is found, only Node and the system's tools.
  NodeFS.mkdirSync(bin);
  NodeFS.symlinkSync(process.execPath, NodePath.join(bin, "node"));
  const [serverPort, webPort] = [await freePort(), await freePort()];
  const webOrigin = `http://127.0.0.1:${webPort}`;
  // Built from nothing, so no setting or key of this computer reaches either process.
  const env = {
    PATH: [bin, "/usr/bin", "/bin"].join(NodePath.delimiter),
    HOME: dir,
    USERPROFILE: dir,
    TMPDIR: dir,
    NODE_OPTIONS: `--import=${NodeURL.pathToFileURL(recorder).href}`,
    OUTGOING_LOG: log,
  };
  const children: Array<NodeChildProcess.ChildProcess> = [];
  const start = (
    cwd: string,
    args: Array<string>,
    extra: Record<string, string>,
    ready: RegExp,
  ) => {
    const child = NodeChildProcess.spawn(process.execPath, args, {
      cwd,
      env: { ...env, ...extra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    let output = "";
    return new Promise<RegExpMatchArray>((resolve, reject) => {
      const read = (chunk: Buffer) => {
        output += chunk.toString();
        const match = output.match(ready);
        if (match) resolve(match);
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("exit", (code) => reject(new Error(`exit ${code}: ${output.slice(-2000)}`)));
    });
  };
  const stop = (child: NodeChildProcess.ChildProcess) =>
    new Promise<unknown>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode);
      AbortSignal.timeout(10_000).addEventListener("abort", () => child.kill("SIGKILL"));
      child.once("exit", resolve);
      child.kill("SIGTERM");
    });

  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  // Also runs when the test times out.
  onTestFinished(async () => {
    await browser?.close();
    await Promise.all(children.map(stop));
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  await start(
    webDir,
    [NodePath.join(webDir, "node_modules/vite-plus/bin/vp"), "dev"],
    {
      PORT: String(webPort),
      T3CODE_PORT: String(serverPort),
      T3CODE_SINGLE_ORIGIN_DEV: "1",
    },
    /Local:/,
  );
  const [, pairingUrl] = await start(
    serverDir,
    ["src/bin.ts"],
    {
      T3CODE_HOME: NodePath.join(dir, "home"),
      T3CODE_PORT: String(serverPort),
      T3CODE_NO_BROWSER: "1",
      VITE_DEV_SERVER_URL: webOrigin,
    },
    /pairingUrl: (\S+)/,
  );

  browser = await chromium.launch();
  const page = await browser.newPage();
  // A first start of the web dev server is slow: the test's own time limit is the ceiling.
  page.setDefaultTimeout(0);
  const asked: Array<string> = [];
  const outside = (address: string) => !LOOPBACK.test(new URL(address).hostname);
  await page.route(
    (url) => outside(url.href),
    (route) => {
      asked.push(route.request().url());
      return route.abort();
    },
  );
  await page.routeWebSocket(
    (url) => outside(url.href),
    (socket) => {
      asked.push(socket.url());
      void socket.close();
    },
  );
  await page.goto(pairingUrl!);
  // The app itself, past pairing: a clean start opens on the setup screen.
  await page.getByText("Set up your agents").waitFor();

  await browser.close();
  // Stopping the server also sends whatever it had queued.
  await Promise.all(children.map(stop));
  const outgoing = [...asked, ...NodeFS.readFileSync(log, "utf8").split("\n").filter(Boolean)];
  // The model list is read at every start, so an empty record would mean the recorder is broken.
  expect(outgoing).toContainEqual(expect.stringContaining("model-manifest.json"));
  expect(outgoing.filter((address) => T3_CODE.test(address))).toEqual([]);
});
