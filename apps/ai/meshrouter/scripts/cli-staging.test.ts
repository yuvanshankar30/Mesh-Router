import * as NodeServices from "@effect/platform-node/NodeServices";
import { symlinksSupported } from "@meshrouter/shared/testing/symlinks";
import { assert, it } from "@effect/vitest";
import * as FileSystem from "effect/FileSystem";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Path from "effect/Path";

import {
  decodeWorkspaceConfig,
  pruneOnnxBindings,
  StagePackageMutationOutsideStageError,
} from "./build-cli-archive.ts";

it.layer(NodeServices.layer)("CLI archive staging", (it) => {
  it.effect("decodes the repo allowBuilds and every file: tarball it names exists", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repoRoot = path.join(import.meta.dirname, "..");
      const { allowBuilds = {} } = yield* decodeWorkspaceConfig(
        yield* fs.readFileString(path.join(repoRoot, "pnpm-workspace.yaml")),
      );
      for (const key of Object.keys(allowBuilds)) {
        const tarball = key.split("@file:")[1]?.replace(/\(patch_hash=[a-f0-9]+\)$/, "");
        if (tarball === undefined) continue;
        assert.isTrue(
          yield* fs.exists(path.join(repoRoot, tarball)),
          `allowBuilds names a missing tarball: ${key}`,
        );
      }
    }),
  );

  it.effect("refuses to prune onnxruntime-node bindings that resolve outside the stage", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "mesh-stage-gvs-guard-" });
        const externalStore = path.join(root, "global-virtual-store/onnxruntime-node");
        const stageDir = path.join(root, "stage");

        yield* fs.makeDirectory(path.join(externalStore, "bin/napi-v6/linux/x64"), {
          recursive: true,
        });
        yield* fs.makeDirectory(path.join(externalStore, "bin/napi-v6/darwin/arm64"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          path.join(externalStore, "bin/napi-v6/darwin/arm64/onnxruntime_binding.node"),
          "darwin-binary",
        );
        yield* fs.makeDirectory(path.join(stageDir, "node_modules"), { recursive: true });

        if (symlinksSupported) {
          yield* fs.symlink(externalStore, path.join(stageDir, "node_modules/onnxruntime-node"));

          const exit = yield* Effect.exit(pruneOnnxBindings(stageDir, "linux", "x64"));
          assert.isTrue(Exit.isFailure(exit));
          if (Exit.isFailure(exit)) {
            const err = Cause.squash(exit.cause);
            assert.instanceOf(err, StagePackageMutationOutsideStageError);
          }
          assert.isTrue(
            yield* fs.exists(
              path.join(externalStore, "bin/napi-v6/darwin/arm64/onnxruntime_binding.node"),
            ),
          );

          yield* fs.remove(path.join(stageDir, "node_modules/onnxruntime-node"));
        }

        const localStore = path.join(
          stageDir,
          "node_modules/.pnpm/onnxruntime-node@1.0.0/node_modules/onnxruntime-node",
        );
        yield* fs.makeDirectory(path.join(localStore, "bin/napi-v6/linux/x64"), {
          recursive: true,
        });
        yield* fs.makeDirectory(path.join(localStore, "bin/napi-v6/linux/arm64"), {
          recursive: true,
        });
        yield* fs.makeDirectory(path.join(localStore, "bin/napi-v6/darwin/arm64"), {
          recursive: true,
        });
        if (symlinksSupported) {
          yield* fs.symlink(localStore, path.join(stageDir, "node_modules/onnxruntime-node"));
        } else {
          yield* fs.copy(localStore, path.join(stageDir, "node_modules/onnxruntime-node"));
        }

        yield* pruneOnnxBindings(stageDir, "linux", "x64");
        assert.isTrue(
          yield* fs.exists(
            path.join(stageDir, "node_modules/onnxruntime-node/bin/napi-v6/linux/x64"),
          ),
        );
        assert.isFalse(
          yield* fs.exists(
            path.join(stageDir, "node_modules/onnxruntime-node/bin/napi-v6/linux/arm64"),
          ),
        );
        assert.isFalse(
          yield* fs.exists(path.join(stageDir, "node_modules/onnxruntime-node/bin/napi-v6/darwin")),
        );
      }),
    ),
  );

  it.effect("keeps only the ONNX dylib the macOS binding loads", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const stageDir = yield* fs.makeTempDirectoryScoped({ prefix: "mesh-stage-onnx-dylib-" });
        const machineDir = path.join(
          stageDir,
          "node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64",
        );
        yield* fs.makeDirectory(machineDir, { recursive: true });
        for (const file of [
          "onnxruntime_binding.node",
          "libonnxruntime.1.dylib",
          "libonnxruntime.1.31.1.dylib",
        ]) {
          yield* fs.writeFileString(path.join(machineDir, file), file);
        }

        yield* pruneOnnxBindings(stageDir, "mac", "arm64");

        assert.deepStrictEqual((yield* fs.readDirectory(machineDir)).toSorted(), [
          "libonnxruntime.1.dylib",
          "onnxruntime_binding.node",
        ]);
      }),
    ),
  );
});
