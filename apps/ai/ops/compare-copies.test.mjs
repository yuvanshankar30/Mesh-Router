// node --test apps/ai/ops/compare-copies.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("compare-copies.mjs", import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), "compare-copies-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const MIGRATIONS = "meshrouter/apps/server/src/persistence/Migrations";
const git = (folder, ...args) =>
  execFileSync(
    "git",
    ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { encoding: "utf8" },
  ).trim();

/** A made-up repo with `files`, committed. */
function repo(name, files) {
  const folder = path.join(root, name);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  }
  git(folder, "init", "-q");
  git(folder, "add", "-A");
  git(folder, "commit", "-qm", "made up");
  return folder;
}

const here = repo("here", {
  "apps/ai/gate/same.ts": "same\n",
  "apps/ai/gate/changed.ts": "public line\n",
  "apps/ai/ops/new-here.sh": "new\n",
  [`apps/ai/${MIGRATIONS}/001_first.ts`]: "one\n",
});
const base = git(here, "rev-parse", "HEAD");
const old = repo("old", {
  "private/gate/same.ts": "same\n",
  "private/gate/changed.ts": "SECRET line\n",
  "private/gate/only-old.ts": "SECRET file\n",
  [`private/${MIGRATIONS}/001_first.ts`]: "one\n",
  [`private/${MIGRATIONS}/002_second.ts`]: "two\n",
  "outside.txt": "not part of the app\n",
});

const run = () => {
  const temp = path.join(root, "tmp");
  mkdirSync(temp, { recursive: true });
  const result = spawnSync(
    process.execPath,
    [script, path.join(old, "private"), here, "--base", base],
    { encoding: "utf8", env: { ...process.env, TMPDIR: temp } },
  );
  return { ...result, left: readdirSync(temp) };
};

test("prints counts and file names, never what is in a file", () => {
  const { status, stdout, stderr, left } = run();
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.equal(
    stdout,
    [
      "Only in the old copy: 1",
      "  gate/only-old.ts",
      "Only in this repo: 1",
      "  ops/new-here.sh",
      "Changed: 1",
      "  gate/changed.ts",
      "",
      "Database migrations",
      "In the old copy and missing here: 1",
      `  ${MIGRATIONS}/002_second.ts`,
      "Changed: 0",
      "",
    ].join("\n"),
  );
  assert.deepEqual(left, []);
  assert.equal(git(old, "status", "--porcelain"), "");
  assert.equal(git(here, "status", "--porcelain"), "");
});

test("stops when the old copy has unsaved changes", () => {
  writeFileSync(path.join(old, "private/gate/same.ts"), "edited\n");
  const { status, stdout, stderr, left } = run();
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /unsaved changes/);
  assert.deepEqual(left, []);
});
