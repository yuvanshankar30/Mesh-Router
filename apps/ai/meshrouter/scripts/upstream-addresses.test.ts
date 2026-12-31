// oxlint-disable effecttsgo/node-builtin-import -- reads the shipped sources to look for the addresses that are not ours
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";

const repository = NodePath.join(import.meta.dirname, "..");
// The store page and chat server of another project: a clean start must open neither.
const FOREIGN_ADDRESS = /\b6787819824\b|discord\.gg\/jn4EGJjrvv/i;

const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  "build",
  ".build",
  ".generated",
  "Pods",
  "Tests",
  "test",
  "fixtures",
  "replays",
  "translations",
  "testkit",
  "stories",
]);
const SOURCE =
  /\.(?:tsx?|[cm]?js|jsonc?|ya?ml|toml|xml|swift|kt|sh|ps1|podspec|gradle|plist|html)$/;

const shippedSources = (directory: string): ReadonlyArray<string> =>
  NodeFS.readdirSync(NodePath.join(repository, directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        return SKIPPED_DIRECTORIES.has(entry.name) ? [] : shippedSources(path);
      }
      return SOURCE.test(entry.name) && !/\.test\.[a-z]+$/.test(entry.name) ? [path] : [];
    },
  );

it("no shipped source opens another project's store page or chat server", () => {
  const files = [
    "apps/server",
    "apps/web",
    "apps/mobile",
    "apps/watch",
    "apps/mac",
    "packages",
    "scripts",
    "../../../.github",
    "../gate",
    "../ops",
  ].flatMap(shippedSources);
  const packaging = ["package.json", "pnpm-workspace.yaml", "pnpm-lock.yaml"];
  for (const app of ["apps/mobile/", "apps/watch/", "apps/mac/"]) {
    assert.isTrue(
      files.some((file) => file.startsWith(app)),
      app,
    );
  }
  const found = [...files, ...packaging].flatMap((file) =>
    NodeFS.readFileSync(NodePath.join(repository, file), "utf8")
      .split("\n")
      // Comments and podspec author credits are neither contacted nor shown.
      .filter(
        (line) => FOREIGN_ADDRESS.test(line) && !/^\s*(?:\/\/|\*|\/\*|#|s\.author)/.test(line),
      )
      .map((line) => `${file}: ${line.trim()}`),
  );
  assert.deepEqual(found, []);
});
