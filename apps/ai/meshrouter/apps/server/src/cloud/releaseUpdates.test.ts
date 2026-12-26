// oxlint-disable effecttsgo/node-builtin-import -- reads the shipped sources to look for T3 Code addresses
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";

import { runUpdate } from "../cli/update.ts";
import * as ServerConfig from "../config.ts";
import * as CliService from "../cli/service.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as BootService from "./bootService.ts";
import { ensurePinnedRuntimeInstalled, pinnedRuntimePaths } from "./pinnedRuntime.ts";
import { RELEASE_UPDATES_REFUSAL } from "./releaseUpdates.ts";

const version = "1.2.3";
const releaseBaseUrl = "https://mirror.example.com/releases";

// Any request or process means a published release, which is T3 Code, is on its way in.
const untouched = Layer.mergeAll(
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => Effect.die(`unexpected request to ${request.url}`)),
  ),
  Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) => Effect.die(`unexpected process ${input.command}`),
    }),
  ),
  Layer.succeed(HostProcess.Platform, "darwin"),
  Layer.succeed(HostProcess.Architecture, "arm64"),
  Layer.succeed(HostProcess.UserId, 501),
  Layer.succeed(HostProcess.Environment, { T3CODE_RELEASE_BASE_URL: releaseBaseUrl }),
);

it.layer(NodeServices.layer)("published t3 releases", (it) => {
  it.effect("are never installed, not even from a mirror or T3 Code's own cache", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-release-updates-" });
      const cached = pinnedRuntimePaths(path, baseDir, version, "darwin");
      yield* fs.makeDirectory(cached.versionDir, { recursive: true });
      yield* fs.writeFileString(cached.entryPath, "T3 Code");
      yield* fs.writeFileString(cached.sentinelPath, `${version}\n`);
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-release-updates-home-" });
      const config = yield* ServerConfig.ServerConfig.pipe(
        Effect.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
      );
      const before = yield* fs.readDirectory(baseDir, { recursive: true });

      const pinned = yield* ensurePinnedRuntimeInstalled({
        baseDir,
        version,
        fs,
        path,
        platform: "darwin",
        arch: "arm64",
        httpClient: yield* HttpClient.HttpClient,
        runner: yield* ProcessRunner.ProcessRunner,
        releaseBaseUrl,
        validate: () => Effect.void,
      }).pipe(Effect.flip);
      const service = BootService.layer({ baseDir, logsDir: config.logsDir, cliVersion: version });
      const [update, installed, reconciled] = yield* Effect.all([
        runUpdate({
          baseDir,
          logsDir: config.logsDir,
          databasePath: config.dbPath,
          serverRuntimeStatePath: config.serverRuntimeStatePath,
          channel: undefined,
          requestedVersion: version,
          allowDowngrade: true,
          assumeYes: true,
        }).pipe(Effect.flip),
        BootService.BootService.pipe(
          Effect.flatMap((boot) => boot.install({ allowDowngrade: true })),
          Effect.flip,
        ),
        CliService.reconcileService({ allowDowngrade: true }).pipe(Effect.flip),
      ]).pipe(
        Effect.provide(
          Layer.mergeAll(service, ServerConfig.layer(config), ManagedPolicy.layerTest()),
        ),
        Effect.provideService(HostProcess.HomeDirectory, home),
      );

      for (const error of [pinned, update, installed, reconciled]) {
        assert.equal(error.message, RELEASE_UPDATES_REFUSAL);
      }
      assert.deepEqual(yield* fs.readDirectory(baseDir, { recursive: true }), before);
      assert.deepEqual(yield* fs.readDirectory(home, { recursive: true }), []);
    }).pipe(Effect.provide(untouched)),
  );
});

const repository = NodePath.join(import.meta.dirname, "../../../..");
const T3_CODE_ADDRESS =
  /\bt3\.(?:codes|chat|gg|tools)\b|\bpingdotgg\/t3code\b|registry\.npmjs\.org\/t3\b|\bnpx t3\b|\bnpm install -g t3\b|\bt3@(?:latest|nightly)\b/i;
// Nothing here is opened on a clean start or by an update.
const ALLOWED = new Set([
  "packages/contracts/src/t3ProjectFile.ts", // the t3.json format's schema id
  "packages/client-runtime/src/threadRowPreviewThreads.ts", // sample rows in Settings
  "packages/source-control-github/src/server/githubStackRebase.ts", // a commit author address
  "apps/web/src/components/cloud/TunnelUsage.tsx", // T3 Connect plans, which this build leaves out
  "apps/web/src/components/clerk/T3ChatUserProfilePage.tsx",
  "apps/web/src/components/clerk/T3ConnectUserProfilePage.tsx",
]);

const shippedSources = (directory: string): ReadonlyArray<string> =>
  NodeFS.readdirSync(NodePath.join(repository, directory), { recursive: true, encoding: "utf8" })
    .map((file) => `${directory}/${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));

it("no shipped source names a T3 Code service, repository or package", () => {
  const packages = NodeFS.readdirSync(NodePath.join(repository, "packages")).map(
    (name) => `packages/${name}/src`,
  );
  const files = ["apps/server/src", "apps/web/src", ...packages]
    .filter((directory) => NodeFS.existsSync(NodePath.join(repository, directory)))
    .flatMap(shippedSources);
  assert.isAbove(files.length, 1_000);
  const found = [
    ...files,
    "scripts/install.sh",
    "scripts/install.ps1",
    "scripts/npm-launcher/t3.mjs",
  ]
    .filter((file) => !ALLOWED.has(file))
    .flatMap((file) =>
      NodeFS.readFileSync(NodePath.join(repository, file), "utf8")
        .split("\n")
        .filter((line) => T3_CODE_ADDRESS.test(line) && !/^\s*(?:\/\/|\*|\/\*)/.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    );
  assert.deepEqual(found, []);
});
