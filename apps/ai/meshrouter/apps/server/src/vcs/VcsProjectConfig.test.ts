import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { OLD_VCS_FOLDER } from "@meshrouter/contracts/legacyNames";
import { FOLDER } from "@meshrouter/contracts/names";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as VcsProjectConfig from "./VcsProjectConfig.ts";

const layerTest = VcsProjectConfig.layer.pipe(Layer.provideMerge(NodeServices.layer));

it.layer(layerTest)("vcs.json", (it) => {
  it.effect("is read from the project's old folder until the new one has it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* VcsProjectConfig.VcsProjectConfig;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const write = (folder: string, kind: string) =>
        fs
          .makeDirectory(path.join(cwd, folder), { recursive: true })
          .pipe(
            Effect.andThen(
              fs.writeFileString(
                path.join(cwd, folder, "vcs.json"),
                JSON.stringify({ vcsKind: kind }),
              ),
            ),
          );

      yield* write(OLD_VCS_FOLDER, "jj");
      assert.equal(yield* config.resolveKind({ cwd }), "jj");
      yield* write(FOLDER, "git");
      assert.equal(yield* config.resolveKind({ cwd }), "git");
    }),
  );
});
