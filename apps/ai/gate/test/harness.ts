import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { convertV4MiniflareOptions, Miniflare, Response as MiniResponse } from "miniflare";
import { buildAssets } from "../scripts/build-assets.mjs";
import {
  OLD_PROTOCOL_HEADER,
  OLD_WELL_KNOWN,
  OLD_X_HEADER,
} from "../../meshrouter/packages/contracts/src/legacyNames.ts";
import { bindingName, type Settings } from "../src/settings.ts";

export const ORIGIN = "https://meshrouter.example.net";
export const OWNER = "owner@kite.example";
export const SETTINGS: Settings = {
  origin: ORIGIN,
  workerName: "meshrouter-gate",
  allowedEmails: [OWNER, "owner.two@example.net"],
  firebase: { projectId: "example", apiKey: "public-key", authDomain: "meshrouter.example.net" },
  computers: [
    { id: "pc", label: "pc", vpcServiceId: "service-1" },
    { id: "mac", label: "mac", vpcServiceId: "service-2" },
  ],
};
export const INLINE = "document.documentElement.dataset.boot = '1';";
const root = fileURLToPath(new URL("..", import.meta.url));

export async function bundle(entry: string): Promise<string> {
  const result = await build({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2023",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:workers"],
    logLevel: "warning",
  });
  return result.outputFiles[0]?.text ?? "";
}

export async function fixtureAssets() {
  const dir = await mkdtemp(path.join(tmpdir(), "gate-test-"));
  const app = path.join(dir, "app");
  await mkdir(path.join(app, "assets"), { recursive: true });
  await writeFile(
    path.join(app, "index.html"),
    `<!doctype html><head><link rel="manifest" href="/manifest.webmanifest" /><!-- <script>no</script> --><script>${INLINE}</script><script type="module" src="/assets/app-abc.js"></script></head><p>PRIVATE-APP</p>`,
  );
  await writeFile(path.join(app, "assets/app-abc.js"), "console.log('PRIVATE-APP')");
  await writeFile(path.join(app, "assets/app-abc.js.map"), "{}");
  await writeFile(path.join(app, "build-id.json"), '{"id":"0123456789abcdef"}');
  await writeFile(path.join(app, "assets/inter-latin-wght-normal-x.woff2"), "font");
  await writeFile(path.join(app, "manifest.webmanifest"), "{}");
  await writeFile(path.join(app, "epub-preview.html"), "<head></head><p>epub</p>");
  const out = path.join(dir, "out");
  await buildAssets({ appDist: app, out });
  return { dir, app, out };
}

const keys = await generateKeyPair("RS256", { extractable: true });
const jwk = { ...(await exportJWK(keys.publicKey)), kid: "test", alg: "RS256", use: "sig" };
export const publicJwk = jwk;

export function claims(overrides: JWTPayload & Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: "https://securetoken.google.com/example",
    aud: "example",
    sub: "user-1",
    iat: now,
    exp: now + 3600,
    auth_time: now,
    email: OWNER,
    email_verified: true,
    firebase: { sign_in_provider: "google.com" },
    ...overrides,
  };
}

export const idToken = (overrides: Record<string, unknown> = {}, key = keys.privateKey) =>
  new SignJWT(claims(overrides)).setProtectedHeader({ alg: "RS256", kid: "test" }).sign(key);

export const heard: { key: string | null; cookie: string | null; form: Record<string, string> }[] =
  [];

/** A stand-in Groq. The "audio" says how it should answer. */
async function groq(request: Request) {
  const form = await request.formData();
  const file = form.get("file") as File;
  const said = await file.text();
  heard.push({
    key: request.headers.get("authorization"),
    cookie: request.headers.get("cookie"),
    form: {
      name: file.name,
      model: String(form.get("model")),
      format: String(form.get("response_format")),
    },
  });
  if (/^\d+$/.test(said)) return new MiniResponse("secret detail", { status: Number(said) });
  const segments =
    said === "silence"
      ? [{ text: " Thank you.", no_speech_prob: 0.9, avg_logprob: -1.2 }]
      : [{ text: ` ${said}`, no_speech_prob: 0.01, avg_logprob: -0.1 }];
  return MiniResponse.json({ text: said, segments });
}

export interface Options {
  bindings?: Record<string, unknown>;
  durable?: boolean;
  assetsDir: string;
  alerts?: string[];
  /** Ids of computers that each get a stand-in of their own. The others share one. */
  apart?: string[];
  /** The Worker under test, when not the usual test one. */
  entry?: string;
}

export async function startGate(options: Options) {
  const mf = new Miniflare(await gateOptions(options));
  await mf.ready;
  return mf;
}

/** With `mf.setOptions` these start the gate again, on what it had stored. */
export async function gateOptions({
  assetsDir,
  bindings,
  durable = true,
  alerts,
  apart = [],
  entry = "test/worker.ts",
}: Options) {
  const flags = ["no_websocket_standard_binary_type"];
  const names = JSON.stringify({ OLD_PROTOCOL_HEADER, OLD_WELL_KNOWN, OLD_X_HEADER });
  const standIn = `const { OLD_PROTOCOL_HEADER, OLD_WELL_KNOWN, OLD_X_HEADER } = ${names};
${await readFile(path.join(root, "test/computer.js"), "utf8")}`;
  return convertV4MiniflareOptions({
    workers: [
      {
        name: "gate",
        modules: true,
        script: await bundle(entry),
        compatibilityDate: "2026-12-01",
        compatibilityFlags: flags,
        durableObjects: durable ? { GATE: { className: "Gate", useSQLite: true } } : {},
        bindings: Object.fromEntries(
          Object.entries(
            bindings ?? {
              GATE_SETTINGS: SETTINGS,
              MESH_TOKEN_PC: "token-pc",
              GROQ_API_KEY: "groq-key",
            },
          ).map(([name, value]) => [
            name,
            typeof value === "string" ? value : JSON.stringify(value),
          ]),
        ),
        // mac has a service but no token, so it is offline.
        serviceBindings: {
          COMPUTER_PC: "computer",
          COMPUTER_MAC: "computer",
          COMPUTER_LAB_2: "computer",
          ...Object.fromEntries(apart.map((id) => [`COMPUTER_${bindingName(id)}`, `own-${id}`])),
        },
        assets: {
          directory: assetsDir,
          binding: "ASSETS",
          run_worker_first: true,
          routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
          assetConfig: { html_handling: "none", not_found_handling: "none" },
        },
        outboundService: async (request) => {
          if (request.url.startsWith("https://www.googleapis.com/service_accounts/v1/jwk/"))
            return MiniResponse.json({ keys: [jwk] });
          if (request.url === "https://api.groq.com/openai/v1/audio/transcriptions")
            return groq(request as unknown as Request);
          if (alerts && request.url === "https://ntfy.sh/example-topic") {
            alerts.push(await request.text());
            return new MiniResponse(null, { status: 204 });
          }
          return new MiniResponse("no network", { status: 500 });
        },
      },
      ...["computer", ...apart.map((id) => `own-${id}`)].map((name) => ({
        name,
        modules: true,
        script: standIn,
        compatibilityDate: "2026-12-01",
        compatibilityFlags: flags,
      })),
    ],
  });
}
