// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/global-timers -- Helpers for scripts around raw sockets; they run no Effect.
// A local gate in Miniflare, its made-up sign-in and a link with a set delay. Used by
// connect-metrics.ts and ../../../../../gate/scripts/two-people.mjs.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { app, cleanups, freePort } from "./computer.ts";

const gate = NodePath.resolve(app, "../gate");

export interface GateOptions {
  /** Instead of the dev gate's own, which lists the one computer "pc". */
  readonly settings?: object;
  /** More addresses and tokens of computers. */
  readonly bindings?: Record<string, string>;
  /** Gets a way to start the gate again with other settings, on what it stored, as a deploy does. */
  readonly onStart?: (deploy: (settings: object) => Promise<void>) => void;
}

/** The dev gate with one computer, "pc". `assets` may be an empty folder: a phone reads no page. */
export async function startGate(
  computerPort: number,
  token: string,
  assets: string,
  options: GateOptions = {},
) {
  const require = NodeModule.createRequire(NodePath.join(gate, "package.json"));
  const load = (name: string) => import(NodeURL.pathToFileURL(require.resolve(name)).href);
  const [{ build }, { Miniflare, convertV4MiniflareOptions }] = await Promise.all([
    load("esbuild"),
    load("miniflare"),
  ]);
  const worker = await build({
    entryPoints: [NodePath.join(gate, "src/dev.ts")],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2023",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:workers"],
    logLevel: "warning",
  });
  // The made-up settings of the dev gate. Only whole-line comments in that file.
  const dev = JSON.parse(
    NodeFS.readFileSync(NodePath.join(gate, "wrangler.dev.jsonc"), "utf8").replace(
      /^\s*\/\/.*$/gm,
      "",
    ),
  ) as { vars: { GATE_SETTINGS: { computers: ReadonlyArray<{ id: string }> } } };
  const devSettings = dev.vars.GATE_SETTINGS;
  const port = await freePort();
  const optionsFor = (settings: object) =>
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port,
      workers: [
        {
          name: "gate",
          modules: true,
          script: worker.outputFiles[0].text,
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["no_websocket_standard_binary_type"],
          durableObjects: { GATE: { className: "Gate", useSQLite: true } },
          bindings: {
            GATE_SETTINGS: settings,
            DEV_COMPUTER_PC: `http://127.0.0.1:${computerPort}`,
            MESH_TOKEN_PC: token,
            ...options.bindings,
          },
          assets: {
            directory: assets,
            binding: "ASSETS",
            run_worker_first: true,
            routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
            assetConfig: { html_handling: "none", not_found_handling: "none" },
          },
        },
      ],
    });
  const mf = new Miniflare(
    optionsFor(
      options.settings ?? {
        ...devSettings,
        computers: devSettings.computers.filter(({ id }) => id === "pc"),
      },
    ),
  );
  cleanups.push(() => mf.dispose());
  await mf.ready;
  options.onStart?.(async (settings) => {
    await mf.setOptions(optionsFor(settings));
    await mf.ready;
  });
  return port;
}

/** Signs the made-up owner in and returns the session cookie's value. */
export async function signIn(origin: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const idToken = `${part({ alg: "none" })}.${part({
    iss: "https://securetoken.google.com/demo-meshrouter",
    aud: "demo-meshrouter",
    sub: "speed-check",
    iat: now,
    exp: now + 3600,
    auth_time: now,
    email: "owner@kite.example",
    email_verified: true,
    firebase: { sign_in_provider: "google.com" },
  })}.`;
  const response = await fetch(`${origin}/gate/signin`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0]?.split("=")[1];
  if (response.status !== 204 || !cookie) throw new Error(`Sign-in answered ${response.status}`);
  return cookie;
}

/** Passes TCP on to `port`, each way `delayMs` late, and can lose its connections. */
export async function delayedLink(port: number, delayMs: number) {
  const pairs = new Set<{ near: NodeNet.Socket; far: NodeNet.Socket; silent: boolean }>();
  const server = NodeNet.createServer({ noDelay: true }, (near) => {
    const far = NodeNet.connect({ port, host: "127.0.0.1", noDelay: true });
    const pair = { near, far, silent: false };
    pairs.add(pair);
    const later = (run: () => void) => (delayMs === 0 ? run() : void setTimeout(run, delayMs));
    for (const [from, to] of [
      [near, far],
      [far, near],
    ] as const) {
      from.on("data", (chunk) =>
        later(() => {
          if (!pair.silent && !to.destroyed) to.write(chunk);
        }),
      );
      from.on("error", () => undefined);
      from.on("close", () => {
        pairs.delete(pair);
        later(() => to.destroy());
      });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const drop = () => {
    for (const { near, far } of pairs) {
      near.destroy();
      far.destroy();
    }
  };
  cleanups.push(() => {
    drop();
    server.close();
  });
  return {
    port: (server.address() as NodeNet.AddressInfo).port,
    /** Every open connection stays open and carries nothing more; new ones work. */
    silence: () => {
      for (const pair of pairs) pair.silent = true;
    },
    drop,
  };
}
