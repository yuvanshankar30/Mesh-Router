import * as NodeServices from "@effect/platform-node/NodeServices";
import { symlinksSupported } from "@meshrouter/shared/testing/symlinks";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { trimServerInstall } from "./trim-server-install.ts";

/** A deploy in pnpm's layout: store entries, links between them and links at the top. */
const makeDeploy = Effect.fn(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "mesh-trim-" });
  const write = Effect.fn(function* (file: string, text = "x") {
    yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
    yield* fs.writeFileString(path.join(root, file), text);
  });
  const link = Effect.fn(function* (from: string, entry: string, dependency: string) {
    const at = path.join(root, from);
    yield* fs.makeDirectory(path.dirname(at), { recursive: true });
    yield* fs.symlink(path.join(root, "node_modules/.pnpm", entry, "node_modules", dependency), at);
  });
  const store = (entry: string, dependency: string, file = "package.json") =>
    write(`node_modules/.pnpm/${entry}/node_modules/${dependency}/${file}`);

  yield* write(
    "package.json",
    `{"name":"${name}","dependencies":{"node-pty":"1","@cursor/sdk":"1","onnxruntime-node":"1","effect":"1"}}`,
  );
  yield* write("dist/bin.mjs");
  yield* write("dist/bin.mjs.map");
  yield* write("dist/client/assets/app.js");
  yield* write("dist/client/assets/app.js.map");

  for (const system of ["darwin-arm64", "linux-x64"]) {
    yield* store("node-pty@1", "node-pty", `prebuilds/${system}/pty.node`);
  }
  for (const build of ["cjs", "esm", "bundled"]) {
    yield* store("cursor@1", "@cursor/sdk", `dist/${build}/index.js`);
  }
  yield* store("dependency@1", "@scope/dependency");
  yield* link(
    "node_modules/.pnpm/cursor@1/node_modules/@scope/dependency",
    "dependency@1",
    "@scope/dependency",
  );
  for (const system of ["darwin/arm64", "win32/x64"]) {
    yield* store("onnx@1", "onnxruntime-node", `bin/napi-v6/${system}/binding.node`);
  }
  yield* store("effect@1", "effect");
  yield* store("bundled@1", "@bundled/only");

  yield* link("node_modules/node-pty", "node-pty@1", "node-pty");
  yield* link("node_modules/@cursor/sdk", "cursor@1", "@cursor/sdk");
  yield* link("node_modules/onnxruntime-node", "onnx@1", "onnxruntime-node");
  yield* link("node_modules/effect", "effect@1", "effect");
  yield* link("node_modules/.pnpm/node_modules/@bundled/only", "bundled@1", "@bundled/only");
  yield* write("node_modules/.bin/effect");
  return root;
});

it.layer(NodeServices.layer)("trim server install", (it) => {
  it.effect.skipIf(!symlinksSupported)("keeps only what the server loads from disk", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* makeDeploy("meshrouter");

        yield* trimServerInstall(root, "mac", "arm64");
        // A second run finds nothing more to do.
        yield* trimServerInstall(root, "mac", "arm64");

        const has = (file: string) => fs.exists(path.join(root, file));
        for (const kept of [
          "dist/bin.mjs",
          "dist/client/assets/app.js",
          "node_modules/node-pty/prebuilds/darwin-arm64/pty.node",
          "node_modules/@cursor/sdk/dist/cjs/index.js",
          // Reached only through the package that needs it.
          "node_modules/.pnpm/dependency@1",
          "node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/binding.node",
        ]) {
          assert.isTrue(yield* has(kept), kept);
        }
        for (const removed of [
          "dist/bin.mjs.map",
          "dist/client/assets/app.js.map",
          "node_modules/.pnpm/effect@1",
          "node_modules/.pnpm/bundled@1",
          "node_modules/.bin",
          "node_modules/node-pty/prebuilds/linux-x64",
          "node_modules/@cursor/sdk/dist/esm",
          "node_modules/@cursor/sdk/dist/bundled",
          "node_modules/onnxruntime-node/bin/napi-v6/win32",
        ]) {
          assert.isFalse(yield* has(removed), removed);
        }
        // No link is left pointing at a removed entry, and no empty scope.
        assert.notInclude(yield* fs.readDirectory(path.join(root, "node_modules")), "effect");
        assert.deepStrictEqual(
          yield* fs.readDirectory(path.join(root, "node_modules/.pnpm/node_modules")),
          [],
        );
      }),
    ),
  );

  it.effect.skipIf(!symlinksSupported)("removes nothing from a folder that is not a deploy", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* makeDeploy("@meshrouter/monorepo");

        assert.isTrue(Exit.isFailure(yield* Effect.exit(trimServerInstall(root, "mac", "arm64"))));
        assert.isTrue(yield* fs.exists(path.join(root, "node_modules/.pnpm/effect@1")));
        assert.isTrue(yield* fs.exists(path.join(root, "dist/bin.mjs.map")));
      }),
    ),
  );
});
