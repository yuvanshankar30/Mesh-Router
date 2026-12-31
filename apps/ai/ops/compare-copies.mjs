#!/usr/bin/env node
// Step 1 of docs/guides/one-copy-plan.md: how an older private copy differs from this repo.
//   node apps/ai/ops/compare-copies.mjs OLD [NEW]
// OLD is the folder of the old copy that holds gate, meshrouter and ops. NEW is this repo.
// Prints counts and file names, never what is in a file, and changes neither copy.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const MIGRATIONS = "meshrouter/apps/server/src/persistence/Migrations/";

const git = (folder, ...args) =>
  execFileSync("git", ["-C", folder, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });

/** Unpacks what `tree` of `folder` holds into `into`. */
function unpack(folder, tree, into) {
  mkdirSync(into);
  const archive = `${into}.tar`;
  git(folder, "archive", "-o", archive, ...tree);
  execFileSync("tar", ["-xf", archive, "-C", into]);
}

/** Every file below `root` with what it holds, by its path. */
function files(root) {
  const found = new Map();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const holds = entry.isSymbolicLink() ? Buffer.from(readlinkSync(full)) : readFileSync(full);
    found.set(path.relative(root, full).split(path.sep).join("/"), holds);
  }
  return found;
}

function list(title, names) {
  console.log(`${title}: ${names.length}`);
  for (const name of names.toSorted()) console.log(`  ${name}`);
}

function compare(oldCopy, newCopy, base, work) {
  if (git(oldCopy, "--no-optional-locks", "status", "--porcelain", "--", ".").trim())
    throw new Error("The old copy has unsaved changes. Commit or set them aside, then run again.");
  const root = git(newCopy, "rev-parse", "--show-toplevel").trim();
  unpack(oldCopy, ["HEAD", "."], path.join(work, "old"));
  unpack(root, [`${base}:apps/ai`], path.join(work, "copy"));
  const old = files(path.join(work, "old"));
  const copy = files(path.join(work, "copy"));

  const added = [...old.keys()].filter((name) => !copy.has(name));
  const removed = [...copy.keys()].filter((name) => !old.has(name));
  const changed = [...old.keys()].filter(
    (name) => copy.has(name) && !old.get(name).equals(copy.get(name)),
  );
  const apart = (names) => names.filter((name) => !name.startsWith(MIGRATIONS));
  list("Only in the old copy", apart(added));
  list("Only in this repo", apart(removed));
  list("Changed", apart(changed));
  console.log("\nDatabase migrations");
  // Against what the repo holds now: a later change may have brought one over.
  const here = new Set(git(root, "ls-tree", "-r", "--name-only", "HEAD:apps/ai").split("\n"));
  list(
    "In the old copy and missing here",
    [...old.keys()].filter((name) => name.startsWith(MIGRATIONS) && !here.has(name)),
  );
  list(
    "Changed",
    changed.filter((name) => name.startsWith(MIGRATIONS)),
  );
}

const {
  positionals: [oldCopy, newCopy = fileURLToPath(new URL("../../..", import.meta.url))],
  // The commit that put the app in this repo, so later work does not get in the way.
  values: { base },
} = parseArgs({
  allowPositionals: true,
  options: { base: { type: "string", default: "407fc091" } },
});

if (!oldCopy) {
  console.error("Usage: node apps/ai/ops/compare-copies.mjs OLD [NEW]");
  process.exit(1);
}
const work = mkdtempSync(path.join(tmpdir(), "compare-copies-"));
try {
  compare(oldCopy, newCopy, base, work);
} catch (error) {
  // git says on stderr what it could not do.
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
