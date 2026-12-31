import { CommandId, EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { writeFileStringAtomically } from "@meshrouter/shared/atomicWrite";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

/**
 * A helper about to be launched on a linked computer. It is saved before the launch and removed
 * once its task is recorded, so a crash between the two leaves something to ask that computer for.
 */
const LaunchIntent = Schema.Struct({
  commandId: CommandId,
  environmentId: EnvironmentId,
  scope: Schema.Struct({
    environmentId: EnvironmentId,
    requestNamespace: Schema.String,
    thread: Schema.Struct({
      threadId: ThreadId,
      providerSessionId: Schema.String,
      providerInstanceId: ProviderInstanceId,
    }),
    capabilities: Schema.Array(Schema.String),
    issuedAt: Schema.Number,
  }),
  /** The `mesh_thread_launch` parameters, with the request id that makes asking again safe. */
  launch: Schema.Unknown,
  task: Schema.String,
  checks: Schema.optional(Schema.Array(Schema.String)),
  title: Schema.optional(Schema.String),
  completionWake: Schema.Literals(["always", "settled_only"]),
  /** The linked computer could not check the project before the launch. */
  preflightSkipped: Schema.optional(Schema.Literal(true)),
  /** The work comes back here as a branch. */
  returnWorktree: Schema.optional(Schema.Literal(true)),
});
export type LaunchIntent = typeof LaunchIntent.Type;

const Json = Schema.fromJsonString(LaunchIntent);
const encodeIntent = Schema.encodeEffect(Json);
const decodeIntent = Schema.decodeEffect(Json);

export const makeLaunchIntents = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const directory = path.join(stateDir, "remote-launches");

  const fileOf = (commandId: CommandId) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(commandId))
      .pipe(Effect.map((hash) => path.join(directory, `${Hex.encode(hash)}.json`)));

  return {
    save: Effect.fn("LaunchIntents.save")(function* (intent: LaunchIntent) {
      const contents = yield* encodeIntent(intent);
      yield* writeFileStringAtomically({
        filePath: yield* fileOf(intent.commandId),
        contents,
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      );
    }),
    /** The launch an earlier ask with this command left unconfirmed, if any. */
    get: (commandId: CommandId) =>
      fileOf(commandId).pipe(
        Effect.flatMap((file) => fileSystem.readFileString(file)),
        Effect.flatMap(decodeIntent),
        Effect.orElseSucceed(() => undefined),
      ),
    remove: (commandId: CommandId) =>
      fileOf(commandId).pipe(
        Effect.flatMap((file) => fileSystem.remove(file, { force: true })),
        Effect.ignore({ log: true }),
      ),
    /** What an earlier run of this server left. A file that cannot be read is skipped. */
    list: Effect.gen(function* () {
      const names = yield* fileSystem
        .readDirectory(directory)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      const intents = yield* Effect.forEach(
        names.filter((name) => name.endsWith(".json")),
        (name) =>
          fileSystem.readFileString(path.join(directory, name)).pipe(
            Effect.flatMap(decodeIntent),
            Effect.tapError((cause) =>
              Effect.logWarning("remote-delegation.intent-unreadable", { name, cause }),
            ),
            Effect.option,
          ),
      );
      return intents.flatMap((intent) => (intent._tag === "Some" ? [intent.value] : []));
    }),
  };
});
