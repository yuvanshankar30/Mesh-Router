import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { OLD_PROJECT_FILE } from "@meshrouter/contracts/legacyNames";
import { PROJECT_FILE } from "@meshrouter/contracts/names";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as MeshProjectFileLoader from "./MeshProjectFileLoader.ts";

const layerTest = MeshProjectFileLoader.layer.pipe(Layer.provideMerge(NodeServices.layer));

it.layer(layerTest)("project file", (it) => {
  it.effect("is read under its old name until there is one with the new name", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const loader = yield* MeshProjectFileLoader.MeshProjectFileLoader;
      const root = yield* fs.makeTempDirectoryScoped();
      const icon = loader.load(root).pipe(Effect.map(Option.map((file) => file.iconPath)));
      const write = (file: string, iconPath: string) =>
        fs.writeFileString(path.join(root, file), JSON.stringify({ iconPath }));

      assert.deepEqual(yield* icon, Option.none());
      yield* write(OLD_PROJECT_FILE, "old.svg");
      assert.deepEqual(yield* icon, Option.some("old.svg"));
      yield* write(PROJECT_FILE, "new.svg");
      assert.deepEqual(yield* icon, Option.some("new.svg"));
    }),
  );
});
