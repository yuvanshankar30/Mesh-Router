import * as NodeServices from "@effect/platform-node/NodeServices";
import { OLD_FOLDER } from "@meshrouter/contracts/legacyNames";
import { FOLDER } from "@meshrouter/contracts/names";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { DEFAULT_HOME_MARKER, defaultDataHome, keepDefaultDataHome } from "./dataHome.ts";

const makeHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "data-home-" });
  const current = path.join(home, FOLDER);
  const before = path.join(home, OLD_FOLDER);
  const addChats = (folder: string) =>
    fs.makeDirectory(path.join(folder, "userdata"), { recursive: true });
  return { home, current, before, addChats, marker: path.join(current, DEFAULT_HOME_MARKER) };
});

layer(NodeServices.layer)("the default data folder", (it) => {
  it.effect("is the new one on a new computer", () =>
    Effect.gen(function* () {
      const { home, current } = yield* makeHome;
      expect(yield* defaultDataHome(home)).toBe(current);
    }),
  );

  it.effect("stays the old one when it holds chats", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { home, before, addChats, marker } = yield* makeHome;
      yield* addChats(before);
      expect(yield* defaultDataHome(home)).toBe(before);
      yield* keepDefaultDataHome(home, before);
      expect(yield* fs.exists(marker)).toBe(false);
    }),
  );

  it.effect("stays the old one after a single run in the new folder", () =>
    Effect.gen(function* () {
      const { home, current, before, addChats } = yield* makeHome;
      yield* addChats(before);
      yield* addChats(current);
      yield* keepDefaultDataHome(home, current);
      expect(yield* defaultDataHome(home)).toBe(before);
    }),
  );

  it.effect("stays the new one when the original program makes its folder later", () =>
    Effect.gen(function* () {
      const { home, current, before, addChats } = yield* makeHome;
      yield* addChats(current);
      yield* keepDefaultDataHome(home, current);
      yield* addChats(before);
      expect(yield* defaultDataHome(home)).toBe(current);
    }),
  );
});
