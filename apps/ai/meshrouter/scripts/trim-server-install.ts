#!/usr/bin/env node
/**
 * Shrinks a server folder made by `pnpm --filter ./apps/server deploy --prod` to what the built
 * server loads from disk. The deploy copies every dependency, but all except the runtime externals
 * are already inside dist/. The installers run this after the deploy:
 *   node scripts/trim-server-install.ts DIR
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as HostProcess from "@meshrouter/shared/HostProcess";

import { pruneCursorSdkBuilds, pruneOnnxBindings } from "./build-cli-archive.ts";
import { selectCliRuntimeExternalDependencies } from "./lib/cli-external-packages.ts";

const decodeManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      dependencies: Schema.Record(Schema.String, Schema.String),
    }),
  ),
);

export class NotADeployedServerError extends Schema.TaggedError<NotADeployedServerError>()(
  "NotADeployedServerError",
  { folder: Schema.String },
) {
  override get message(): string {
    return `Nothing was removed. ${this.folder} is not a server folder made by pnpm deploy.`;
  }
}

/** The names in a node_modules folder, with scoped packages as `@scope/name`. */
const packageNames = Effect.fn("trimServerInstall.packageNames")(function* (modules: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names: string[] = [];
  for (const name of yield* fs.readDirectory(modules)) {
    if (name.startsWith(".")) continue;
    if (!name.startsWith("@")) names.push(name);
    else {
      for (const scoped of yield* fs.readDirectory(path.join(modules, name))) {
        names.push(`${name}/${scoped}`);
      }
    }
  }
  return names;
});

/** Keeps the store entries that the runtime externals reach, and removes the others. */
const keepRuntimeExternals = Effect.fn("trimServerInstall.keepRuntimeExternals")(function* (
  root: string,
  externals: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const modules = path.join(root, "node_modules");
  const store = path.join(modules, ".pnpm");
  const entryOf = (folder: string) => path.relative(store, folder).split(path.sep)[0]!;

  const kept = new Set<string>();
  const queue: string[] = [];
  for (const name of externals) queue.push(entryOf(yield* fs.realPath(path.join(modules, name))));
  for (const entry of queue) {
    if (kept.has(entry)) continue;
    kept.add(entry);
    // A store entry holds its package and links to everything that package depends on.
    const siblings = path.join(store, entry, "node_modules");
    for (const name of yield* packageNames(siblings)) {
      const target = yield* fs.realPath(path.join(siblings, name)).pipe(Effect.option);
      if (Option.isSome(target)) queue.push(entryOf(target.value));
    }
  }

  for (const entry of yield* fs.readDirectory(store)) {
    if (entry === "node_modules" || kept.has(entry)) continue;
    const folder = path.join(store, entry);
    if ((yield* fs.stat(folder)).type === "Directory") {
      yield* fs.remove(folder, { recursive: true });
    }
  }

  // Command shims are unused, and would now point at nothing.
  yield* fs.remove(path.join(modules, ".bin"), { recursive: true, force: true });
  for (const folder of [modules, path.join(store, "node_modules")]) {
    if (!(yield* fs.exists(folder))) continue;
    for (const name of yield* packageNames(folder)) {
      // `exists` follows the link, so this is a link to a removed entry.
      if (!(yield* fs.exists(path.join(folder, name)))) {
        yield* fs.remove(path.join(folder, name), { force: true });
      }
    }
    for (const name of yield* fs.readDirectory(folder)) {
      if (name.startsWith("@") && (yield* fs.readDirectory(path.join(folder, name))).length === 0) {
        yield* fs.remove(path.join(folder, name), { recursive: true });
      }
    }
  }
});

export const trimServerInstall = Effect.fn("trimServerInstall")(function* (
  folder: string,
  platform: "mac" | "linux" | "win",
  arch: "arm64" | "x64",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Links are compared with this path, and a temporary folder on macOS is reached through one.
  const root = yield* fs
    .realPath(path.resolve(folder))
    .pipe(Effect.orElseSucceed(() => path.resolve(folder)));
  const refuse = new NotADeployedServerError({ folder: root });
  const manifest = yield* fs.readFileString(path.join(root, "package.json")).pipe(
    Effect.flatMap(decodeManifest),
    Effect.mapError(() => refuse),
  );
  // The repository itself has a store too, so both the name and the built server are checked.
  if (
    manifest.name !== "meshrouter" ||
    !(yield* fs.exists(path.join(root, "node_modules/.pnpm"))) ||
    !(yield* fs.exists(path.join(root, "dist/bin.mjs")))
  ) {
    return yield* refuse;
  }

  yield* keepRuntimeExternals(
    root,
    Object.keys(selectCliRuntimeExternalDependencies(manifest.dependencies)),
  );
  if (yield* fs.exists(path.join(root, "node_modules/onnxruntime-node"))) {
    yield* pruneOnnxBindings(root, platform, arch);
  }
  if (yield* fs.exists(path.join(root, "node_modules/@cursor/sdk"))) {
    yield* pruneCursorSdkBuilds(root);
  }

  const prebuilds = path.join(root, "node_modules/node-pty/prebuilds");
  const own = `${platform === "mac" ? "darwin" : platform === "win" ? "win32" : "linux"}-${arch}`;
  if (yield* fs.exists(path.join(prebuilds, own))) {
    for (const name of yield* fs.readDirectory(prebuilds)) {
      if (name !== own) yield* fs.remove(path.join(prebuilds, name), { recursive: true });
    }
  }

  // Nothing runs with source maps on, and no browser needs them from an installed server.
  const dist = path.join(root, "dist");
  for (const file of yield* fs.readDirectory(dist, { recursive: true })) {
    if (file.endsWith(".map")) yield* fs.remove(path.join(dist, file));
  }
});

if (import.meta.main) {
  Effect.gen(function* () {
    const folder = process.argv[2];
    if (!folder) return yield* new NotADeployedServerError({ folder: "(no folder given)" });
    const platform = yield* HostProcess.Platform;
    const arch = yield* HostProcess.Architecture;
    yield* trimServerInstall(
      folder,
      platform === "darwin" ? "mac" : platform === "win32" ? "win" : "linux",
      arch === "arm64" ? "arm64" : "x64",
    );
  }).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
