// oxlint-disable effecttsgo/node-builtin-import -- reads the shipped sources to look for T3 Code addresses
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";

const repository = NodePath.join(import.meta.dirname, "..");
const T3_CODE_ADDRESS =
  /\bt3\.(?:codes|chat|gg|tools)\b|\bt3tools\.com\b|\bpingdotgg\/|registry\.npmjs\.org\/t3\b|\bnpx t3\b|\bnpm install -g t3\b|\bt3@(?:latest|nightly)\b|apps\.apple\.com\/[^"'`]*t3-code|\b6787819824\b|[?&]id=com\.t3tools|discord\.gg\/jn4EGJjrvv/i;
// Each entry says why it is not opened by a clean start or an update.
const ALLOWED = new Map([
  ["scripts/build-desktop-artifact.ts", "upstream packaging script for the excluded Electron app"],
  ["packages/contracts/src/t3ProjectFile.ts", "the t3.json format's schema id"],
  ["apps/web/src/components/cloud/TunnelUsage.tsx", "T3 Connect plans, left out of this build"],
  [
    "apps/web/src/components/clerk/T3ChatUserProfilePage.tsx",
    "T3 Connect sign-in, left out of this build",
  ],
  [
    "apps/web/src/components/clerk/T3ConnectUserProfilePage.tsx",
    "T3 Connect sign-in, left out of this build",
  ],
  [
    "apps/server/src/speech/LocalSpeechSynthesis.ts",
    "voice files, fetched when speech is turned on",
  ],
  ["packages/audio-cpp/src/runtime.ts", "speech libraries, fetched when speech is turned on"],
]);

const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  "build",
  ".build",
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

it("no shipped source names a T3 Code service, repository, package or store page", () => {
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
  const found = [...files, ...packaging]
    .filter((file) => !ALLOWED.has(file))
    .flatMap((file) =>
      NodeFS.readFileSync(NodePath.join(repository, file), "utf8")
        .split("\n")
        // Comments and podspec author credits are neither contacted nor shown.
        .filter(
          (line) =>
            T3_CODE_ADDRESS.test(
              // Bench scripts use this address only as fake Git author metadata.
              line.replace(/(["'])(?:user\.email=)?bench@t3\.codes\1/g, ""),
            ) && !/^\s*(?:\/\/|\*|\/\*|#|s\.author)/.test(line),
        )
        .map((line) => `${file}: ${line.trim()}`),
    );
  assert.deepEqual(found, []);
});
