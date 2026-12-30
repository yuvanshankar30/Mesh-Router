import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { T3_PROJECT_FILE_NAMES, type T3ProjectFile } from "@t3tools/contracts/t3ProjectFile";
import { T3ProjectFileFromJson } from "@t3tools/shared/t3ProjectFile";

import { projectFileProbe } from "../workspace/WorkspacePaths.ts";

const decodeT3ProjectFileJson = Schema.decodeEffect(T3ProjectFileFromJson);

export class T3ProjectFileLoadError extends Schema.TaggedError<T3ProjectFileLoadError>()(
  "T3ProjectFileLoadError",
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

export class T3ProjectFileLoader extends Context.Service<
  T3ProjectFileLoader,
  {
    /**
     * Missing/unreadable/invalid files return none, with warnings for invalid files. Fails only when
     * the read timed out, because then the file may exist and callers must not cache its absence.
     */
    readonly load: (
      workspaceRoot: string,
    ) => Effect.Effect<Option.Option<T3ProjectFile>, T3ProjectFileLoadError>;
  }
>()("t3/project/T3ProjectFileLoader") {}

const logT3ProjectFileLoadError = (error: T3ProjectFileLoadError) =>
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
  const [fileName, oldFileName] = T3_PROJECT_FILE_NAMES;
  return read(fileName).pipe(Effect.catch(() => read(oldFileName)));
};

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const readFile = Effect.fn("T3ProjectFileLoader.readFile")(function* (
    workspaceRoot: string,
    fileName: string,
  ) {
    const filePath = path.join(workspaceRoot, fileName);
    const raw = yield* projectFileProbe(fileSystem.readFileString(filePath)).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) => {
          if (error.reason._tag === "NotFound") return Effect.succeed(Option.none<string>());
          const failure = new T3ProjectFileLoadError({
            operation: "read",
            workspaceRoot,
            filePath,
            cause: error,
          });
          return error.reason._tag === "TimedOut"
            ? Effect.fail(failure)
            : logT3ProjectFileLoadError(failure).pipe(Effect.as(Option.none<string>()));
        },
      }),
    );
    return { filePath, raw };
  });

  const load: T3ProjectFileLoader["Service"]["load"] = Effect.fn("T3ProjectFileLoader.load")(
    function* (workspaceRoot) {
      const [fileName, oldFileName] = T3_PROJECT_FILE_NAMES;
      const read = yield* readFile(workspaceRoot, fileName);
      const { filePath, raw } = Option.isSome(read.raw)
        ? read
        : yield* readFile(workspaceRoot, oldFileName);
      if (Option.isNone(raw)) {
        return Option.none<T3ProjectFile>();
      }
      return yield* decodeT3ProjectFileJson(raw.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logT3ProjectFileLoadError(
              new T3ProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<T3ProjectFile>())),
        }),
      );
    },
  );

  return T3ProjectFileLoader.of({ load });
});

export const layer = Layer.effect(T3ProjectFileLoader, make);
