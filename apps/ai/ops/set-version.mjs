// MeshRouter's version number, in every file that holds it. Needs only Node.
//   node set-version.mjs          shows each number, and fails if they differ
//   node set-version.mjs 1.0.1    writes a new one
// Apple's build numbers are separate and stay as they are.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../meshrouter/", import.meta.url);
const manifest = /(?<=^  "version": ")[^"]+/gm;
const places = [
  ["../gate/package.json", manifest],
  ["apps/server/package.json", manifest],
  ["apps/web/package.json", manifest],
  ["packages/contracts/package.json", manifest],
  ["apps/mobile/app.config.ts", /(?<=^  version: ")[^"]+/gm],
  ["apps/watch/MeshRouterWatch.xcodeproj/project.pbxproj", /(?<=MARKETING_VERSION = )[^;]+/g],
  ["apps/mac/build.sh", /(?<=<key>CFBundleShortVersionString<\/key><string>)[^<]+/g],
];

const wanted = process.argv[2];
if (process.argv.length > 3 || (wanted !== undefined && !/^\d+\.\d+\.\d+$/.test(wanted))) {
  console.error("usage: node set-version.mjs [X.Y.Z]");
  process.exit(2);
}

const files = places.map(([name, pattern]) => {
  const file = fileURLToPath(new URL(name, root));
  const text = readFileSync(file, "utf8");
  const found = text.match(pattern);
  // Checked for every file before any is written.
  if (!found) throw new Error(`No version number found in ${name}. Nothing was changed.`);
  return { name, file, text, pattern, found };
});

if (wanted) {
  for (const { file, text, pattern } of files) writeFileSync(file, text.replace(pattern, wanted));
  console.log(`Version ${wanted} is in all ${files.length} files.`);
} else {
  for (const { name, found } of files) console.log(`${[...new Set(found)].join(", ")}  ${name}`);
  if (new Set(files.flatMap(({ found }) => found)).size > 1) {
    console.error("The numbers differ.");
    process.exitCode = 1;
  }
}
