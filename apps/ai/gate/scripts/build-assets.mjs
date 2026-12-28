// Fills assets-dist with the built app and the sign-in page.
//   node scripts/build-assets.mjs [appDist] [outDir]
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
export const MAX_ASSET_BYTES = 25 * 1024 * 1024;
// The gate's own paths, and files the asset server would read as configuration.
const RESERVED = ["signin", "_gate", "gate", "env", "_headers", "_redirects"];

/** Tells the app that the gate serves it. The same build without this tag is a local app. */
export const GATE_TAG = '<meta name="meshrouter-gate" content="1">';

function addGateTag(html, name) {
  if (html.includes(GATE_TAG)) return html;
  if (!/<head(\s[^>]*)?>/i.test(html)) throw new Error(`${name} has no <head> for the gate's tag.`);
  return html.replace(/<head(\s[^>]*)?>/i, `$&${GATE_TAG}`);
}

/** SHA-256 of every inline script, as a CSP source value without the prefix. */
export function inlineScriptHashes(html) {
  const hashes = [];
  const pattern = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const [, attributes, body] of html.replaceAll("\r\n", "\n").matchAll(pattern)) {
    if (body === undefined || /\ssrc\s*=/i.test(attributes)) continue;
    hashes.push(createHash("sha256").update(body).digest("base64"));
  }
  return hashes;
}

export async function buildAssets({
  appDist = path.resolve(root, "../meshrouter/apps/web/dist"),
  out = path.join(root, "assets-dist"),
} = {}) {
  await stat(path.join(appDist, "index.html")).catch(() => {
    throw new Error(`No built app at ${appDist}. Run "vp build" in apps/ai/meshrouter/apps/web.`);
  });
  for (const name of RESERVED) {
    if (await stat(path.join(appDist, name)).catch(() => null))
      throw new Error(`The app build has "${name}", which the gate reserves.`);
  }
  await rm(out, { recursive: true, force: true });
  await cp(appDist, out, { recursive: true, filter: (source) => !source.endsWith(".map") });

  const hashes = new Set();
  const tooBig = [];
  let interFont;
  for (const entry of await readdir(out, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const { size } = await stat(file);
    if (size > MAX_ASSET_BYTES) tooBig.push(`${path.relative(out, file)} (${size} bytes)`);
    if (/^inter-latin-wght-normal-.*\.woff2$/.test(entry.name)) interFont = file;
    if (!entry.name.endsWith(".html")) continue;
    const html = await readFile(file, "utf8");
    for (const hash of inlineScriptHashes(html)) hashes.add(hash);
    // Browsers fetch a manifest without cookies unless asked, and the gate would refuse it.
    await writeFile(
      file,
      addGateTag(html, path.relative(out, file)).replace(
        /<link rel="manifest"(?![^>]*crossorigin)/,
        '$& crossorigin="use-credentials"',
      ),
    );
  }
  if (tooBig.length > 0) throw new Error(`Files over 25 MiB: ${tooBig.join(", ")}`);

  await mkdir(path.join(out, "_gate"), { recursive: true });
  await writeFile(path.join(out, "_gate/csp.json"), JSON.stringify({ scripts: [...hashes] }));
  await mkdir(path.join(out, "signin"), { recursive: true });
  for (const name of ["index.html", "signin.css"])
    await cp(path.join(root, "src/signin", name), path.join(out, "signin", name));
  // Without the file the page falls back to the system font, like the app does.
  if (interFont) await cp(interFont, path.join(out, "signin/inter.woff2"));
  await build({
    entryPoints: [path.join(root, "src/signin/signin.ts")],
    outfile: path.join(out, "signin/signin.js"),
    bundle: true,
    format: "esm",
    target: "es2022",
    minify: true,
    legalComments: "none",
    logLevel: "warning",
  });
  return { out, hashes: [...hashes] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [appDist, out] = process.argv.slice(2);
  const result = await buildAssets({
    ...(appDist ? { appDist: path.resolve(appDist) } : {}),
    ...(out ? { out: path.resolve(out) } : {}),
  });
  console.log(`assets ready in ${result.out} (${result.hashes.length} inline script hashes)`);
}
