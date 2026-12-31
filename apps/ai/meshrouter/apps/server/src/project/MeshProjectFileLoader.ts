import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  MESH_PROJECT_FILE_NAMES,
  type MeshProjectFile,
} from "@meshrouter/contracts/meshProjectFile";
import { MeshProjectFileFromJson } from "@meshrouter/shared/meshProjectFile";

import { projectFileProbe } from "../workspace/WorkspacePaths.ts";

const decodeMeshProjectFileJson = Schema.decodeEffect(MeshProjectFileFromJson);

export class MeshProjectFileLoadError extends Schema.TaggedError<MeshProjectFileLoadError>()(
  "MeshProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} the project file at ${this.filePath}.`;
  }
}

export class MeshProjectFileLoader extends Context.Service<
  MeshProjectFileLoader,
  {
    /**
     * Missing/unreadable/invalid files return none, with warnings for invalid files. Fails only when
     * the read timed out, because then the file may exist and callers must not cache its absence.
     */
    readonly load: (
      workspaceRoot: string,
    ) => Effect.Effect<Option.Option<MeshProjectFile>, MeshProjectFileLoadError>;
  }
>()("meshrouter/project/MeshProjectFileLoader") {}

const logMeshProjectFileLoadError = (error: MeshProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** What `read` gives for the project's file, or for the one with the old name if there is no other. */
export const readProjectFile = <A, E, R>(
  read: (fileName: string) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => {
  const [fileName, oldFileName] = MESH_PROJECT_FILE_NAMES;
  return read(fileName).pipe(Effect.catch(() => read(oldFileName)));
};

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const readFile = Effect.fn("MeshProjectFileLoader.readFile")(function* (
    workspaceRoot: string,
    fileName: string,
  ) {
    const filePath = path.join(workspaceRoot, fileName);
    const raw = yield* projectFileProbe(fileSystem.readFileString(filePath)).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) => {
          if (error.reason._tag === "NotFound") return Effect.succeed(Option.none<string>());
          const failure = new MeshProjectFileLoadError({
            operation: "read",
            workspaceRoot,
            filePath,
            cause: error,
          });
          return error.reason._tag === "TimedOut"
            ? Effect.fail(failure)
            : logMeshProjectFileLoadError(failure).pipe(Effect.as(Option.none<string>()));
        },
      }),
    );
    return { filePath, raw };
  });

  const load: MeshProjectFileLoader["Service"]["load"] = Effect.fn("MeshProjectFileLoader.load")(
    function* (workspaceRoot) {
      const [fileName, oldFileName] = MESH_PROJECT_FILE_NAMES;
      const read = yield* readFile(workspaceRoot, fileName);
      const { filePath, raw } = Option.isSome(read.raw)
        ? read
        : yield* readFile(workspaceRoot, oldFileName);
      if (Option.isNone(raw)) {
        return Option.none<MeshProjectFile>();
      }
      return yield* decodeMeshProjectFileJson(raw.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logMeshProjectFileLoadError(
              new MeshProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<MeshProjectFile>())),
        }),
      );
    },
  );

  return MeshProjectFileLoader.of({ load });
});

export const layer = Layer.effect(MeshProjectFileLoader, make);
