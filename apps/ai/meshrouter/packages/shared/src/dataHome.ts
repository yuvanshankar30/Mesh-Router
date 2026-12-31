/** The data folder of a server that nobody chose one for. */
import { OLD_FOLDER } from "@meshrouter/contracts/legacyNames";
import { FOLDER } from "@meshrouter/contracts/names";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** Says that MeshRouter itself made the new folder the default, not a person trying it for one run. */
export const DEFAULT_HOME_MARKER = ".default-home";

/** Where the default data folder of the person with this home can be: the new one, then the one from before. */
export const defaultDataHomes = Effect.fnUntraced(function* (home: string) {
  const path = yield* Path.Path;
  return [path.join(home, FOLDER), path.join(home, OLD_FOLDER)] as const;
});

/**
 * An older install keeps its folder, because worktrees, agents' own records and saved threads hold full paths into it.
 * The marker in the new folder wins over it: without the marker, installing the original program next to MeshRouter
 * would move MeshRouter into that program's folder.
 */
export const defaultDataHome = Effect.fn("dataHome.defaultDataHome")(function* (home: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exists = (target: string) =>
    fileSystem.exists(target).pipe(Effect.orElseSucceed(() => false));
  const [current, before] = yield* defaultDataHomes(home);
  if (yield* exists(path.join(current, DEFAULT_HOME_MARKER))) return current;
  for (const state of ["userdata", "dev"]) {
    if (yield* exists(path.join(before, state))) return before;
  }
  return current;
});

/** For a server that starts in `baseDir`: keeps the new folder the default from now on, if it is that already. */
export const keepDefaultDataHome = Effect.fn("dataHome.keepDefaultDataHome")(function* (
  home: string,
  baseDir: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [current, before] = yield* defaultDataHomes(home);
  if (baseDir !== (yield* defaultDataHome(home))) return;
  if (baseDir === before) {
    return yield* Effect.logInfo(`Using the data folder of an earlier version: ${before}`);
  }
  yield* fileSystem
    .writeFileString(path.join(current, DEFAULT_HOME_MARKER), "")
    .pipe(Effect.ignore);
});
