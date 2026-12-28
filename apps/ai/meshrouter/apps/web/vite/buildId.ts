// oxlint-disable effecttsgo/node-builtin-import -- A build plugin runs outside the Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Plugin } from "vite-plus";

/**
 * Gives the build an id made from its files, so it changes exactly when they do. The page carries
 * it in `<meta name="build-id">` and the site serves it as /build-id.json; an open page that sees
 * another id there is old (src/lib/siteUpdate.ts).
 */
export function buildIdPlugin(): Plugin {
  return {
    name: "meshrouter:build-id",
    apply: "build",
    // After Vite has written every file, those copied from public/ included.
    writeBundle: {
      order: "post",
      sequential: true,
      async handler({ dir }) {
        if (dir === undefined) return;
        const entries = await NodeFSP.readdir(dir, { recursive: true, withFileTypes: true });
        const files = entries
          // The gate serves no source maps.
          .filter((entry) => entry.isFile() && !entry.name.endsWith(".map"))
          .map((entry) => NodePath.join(entry.parentPath, entry.name))
          .sort();
        const hash = NodeCrypto.createHash("sha256");
        for (const file of files) {
          const content = await NodeFSP.readFile(file);
          hash.update(`${NodePath.relative(dir, file)}\0${content.length}\0`).update(content);
        }
        const id = hash.digest("hex").slice(0, 16);
        const index = NodePath.join(dir, "index.html");
        const html = await NodeFSP.readFile(index, "utf8");
        const marked = html.replace(
          "<head>",
          `<head>\n    <meta name="build-id" content="${id}" />`,
        );
        if (marked === html) this.error("index.html has no <head> to carry the build id");
        await NodeFSP.writeFile(index, marked);
        await NodeFSP.writeFile(NodePath.join(dir, "build-id.json"), JSON.stringify({ id }));
      },
    },
  };
}
