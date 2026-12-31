import {
  BUILT_IN_SESSION_TYPES,
  type BuiltInSessionType,
  type CustomSessionType,
  type SessionTypesListResult,
} from "@meshrouter/contracts/sessionType";
import { OLD_FOLDER } from "@meshrouter/contracts/legacyNames";
import { FOLDER } from "@meshrouter/contracts/names";
import { BUILT_IN_SESSION_TYPE_INSTRUCTIONS } from "@meshrouter/provider-core/server/sessionTypes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import { quoteColonPlainScalars } from "./provider/Drivers/skillFrontmatter.ts";

/** Under the MeshRouter home for the whole computer, and under `.meshrouter` in a project's folder. */
export const SESSION_TYPES_FOLDER = "session-types";
const MAX_FILES = 100;
const MAX_FILE_NAME = 100;
const MAX_FILE_BYTES = 32 * 1024;
const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

const BUILT_IN_NAMES: Record<BuiltInSessionType, string> = {
  plan: "Plan",
  implement: "Implement",
  research: "Research",
  orchestrate: "Orchestrate",
};

export interface SessionTypeInstructions {
  readonly name: string;
  readonly instructions: string;
}

const isBuiltIn = (id: string): id is BuiltInSessionType =>
  BUILT_IN_SESSION_TYPES.some((type) => type === id);

const textField = (parsed: unknown, key: string, maxLength: number): string | undefined => {
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const value = Reflect.get(parsed, key);
  if (typeof value !== "string") return undefined;
  const line = value.replaceAll(/\s+/g, " ").trim().slice(0, maxLength).trim();
  return line === "" ? undefined : line;
};

type LoadedFile =
  | { readonly type: CustomSessionType; readonly instructions: string }
  | {
      readonly source: CustomSessionType["source"];
      readonly path: string;
      readonly message: string;
    };

const readFolder = Effect.fn("SessionTypes.readFolder")(function* (
  source: CustomSessionType["source"],
  folder: string,
  /** A repository's link to a file elsewhere on the computer is not followed. */
  within: string | null,
  /** Files that this folder has too, and that count instead. */
  newerFolder?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const list = (directory: string) =>
    fs.readDirectory(directory).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const newer = new Set(newerFolder === undefined ? [] : yield* list(newerFolder));
  const names = (yield* list(folder))
    .filter(
      (name) => name.toLowerCase().endsWith(".md") && !name.startsWith(".") && !newer.has(name),
    )
    .toSorted((left, right) => left.localeCompare(right))
    .slice(0, MAX_FILES);
  if (names.length === 0) return [];
  const { parse } = yield* Effect.promise(() => import("yaml"));
  const root =
    within === null ? null : yield* fs.realPath(within).pipe(Effect.orElseSucceed(() => within));
  return yield* Effect.forEach(
    names,
    (fileName) => {
      const file = path.join(folder, fileName);
      const refuse = (message: string): LoadedFile => ({ source, path: file, message });
      const slug = fileName.slice(0, -".md".length);
      return Effect.gen(function* () {
        if (slug !== slug.trim() || slug.length > MAX_FILE_NAME) {
          return refuse("Its file name is too long, or starts or ends with a space.");
        }
        if (root !== null) {
          const relative = path.relative(root, yield* fs.realPath(file));
          if (relative.startsWith("..") || path.isAbsolute(relative))
            return refuse("It links to a file outside the project.");
        }
        const stat = yield* fs.stat(file);
        if (stat.type !== "File") return refuse("It is not a file.");
        if (Number(stat.size) > MAX_FILE_BYTES) return refuse("It is longer than 32 KB.");
        const text = yield* fs.readFileString(file);
        const matter = FRONTMATTER.exec(text);
        const instructions = text.slice(matter?.[0].length ?? 0).trim();
        if (instructions === "") return refuse("It has no instructions under its header.");
        const header = yield* Effect.try({
          try: (): unknown =>
            matter === null ? {} : parse(quoteColonPlainScalars(matter[1] ?? "")),
          catch: () => "invalid header" as const,
        }).pipe(Effect.option);
        if (Option.isNone(header)) {
          return refuse("The header between the --- lines is not valid YAML.");
        }
        const description = textField(header.value, "description", 200);
        return {
          type: {
            id: `${source}:${slug}`,
            name: textField(header.value, "name", 60) ?? slug,
            ...(description === undefined ? {} : { description }),
            source,
          },
          instructions,
        } satisfies LoadedFile;
      }).pipe(Effect.orElseSucceed(() => refuse("It could not be read.")));
    },
    { concurrency: 8 },
  );
});

const loadCustom = Effect.fn("SessionTypes.loadCustom")(function* (projectRoot: string | null) {
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const computer = yield* readFolder("computer", path.join(baseDir, SESSION_TYPES_FOLDER), null);
  if (projectRoot === null) return computer;
  const folder = path.join(projectRoot, FOLDER, SESSION_TYPES_FOLDER);
  const olderFolder = path.join(projectRoot, OLD_FOLDER, SESSION_TYPES_FOLDER);
  const project = yield* readFolder("project", folder, projectRoot);
  const older = yield* readFolder("project", olderFolder, projectRoot, folder);
  return [...computer, ...project, ...older];
});

/** The session types people wrote on this computer and in a project. Read again on every call. */
export const listCustomSessionTypes = Effect.fn("SessionTypes.list")(function* (
  projectRoot: string | null,
) {
  const files = yield* loadCustom(projectRoot);
  return {
    types: files.flatMap((file) => ("type" in file ? [file.type] : [])),
    problems: files.flatMap((file) => ("type" in file ? [] : [file])),
  } satisfies SessionTypesListResult;
});

/** The instructions behind an id, or undefined when its file is gone or unusable. */
export const resolveSessionType = Effect.fn("SessionTypes.resolve")(function* (
  id: string,
  projectRoot: string | null,
) {
  if (isBuiltIn(id)) {
    return {
      name: BUILT_IN_NAMES[id],
      instructions: BUILT_IN_SESSION_TYPE_INSTRUCTIONS[id],
    } satisfies SessionTypeInstructions;
  }
  const file = (yield* loadCustom(projectRoot)).find(
    (candidate) => "type" in candidate && candidate.type.id === id,
  );
  return file !== undefined && "type" in file
    ? ({ name: file.type.name, instructions: file.instructions } satisfies SessionTypeInstructions)
    : undefined;
});

/** Why an agent cannot use this id, or undefined when it can. */
export const sessionTypeProblem = Effect.fn("SessionTypes.problem")(function* (
  id: string,
  projectRoot: string | null,
) {
  if ((yield* resolveSessionType(id, projectRoot)) !== undefined) return undefined;
  const { types } = yield* listCustomSessionTypes(projectRoot);
  const known = [...BUILT_IN_SESSION_TYPES, ...types.map((type) => type.id)];
  return `Session type ${id} does not exist. Use one of: ${known.join(", ")}. Omit it for normal.`;
});
