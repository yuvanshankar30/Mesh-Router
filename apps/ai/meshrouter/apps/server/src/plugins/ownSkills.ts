/**
 * Skills a person adds from a folder: checked, then copied to where agents look for skills. Only
 * folders copied from here are ever deleted.
 */
import { PROVIDER_DISPLAY_NAMES } from "@meshrouter/contracts/model";
import {
  type InstalledSkill,
  type PluginsChangeResult,
  PluginsError,
  type PluginsSkillCheck,
  type SkillPlace,
} from "@meshrouter/contracts/plugins";
import { ProviderDriverKind, ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import {
  resolveProviderInstanceEnabled,
  type ServerSettings,
} from "@meshrouter/contracts/settings";
import { expandHomePath } from "@meshrouter/provider-core/server/pathExpansion";
import { writeFileStringAtomically } from "@meshrouter/shared/atomicWrite";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
import type { PluginAccount } from "./pluginAccounts.ts";
import { isInside, readFrontmatter, textOf } from "./pluginFiles.ts";

const MAX_FILES = 500;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_SKILL_BYTES = 1024 * 1024;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DESCRIPTION_MAX_CHARS = 1_024;
const SCRIPTS = /\.(?:sh|bash|zsh|fish|py|rb|pl|js|mjs|cjs|ts|ps1|bat|cmd|exe|php|lua)$/i;
const LEFT_OUT = new Set([".git", ".DS_Store"]);
/** Agents that load `~/.agents/skills`. */
const SHARED_FOLDER_READERS: ReadonlyArray<string> = ["codex", "opencode"];

/** The accounts of those agents that are switched on. */
export const sharedSkillReaders = (settings: ServerSettings) =>
  Object.entries(deriveProviderInstanceConfigMap(settings))
    .filter(
      ([, instance]) =>
        SHARED_FOLDER_READERS.includes(instance.driver) && resolveProviderInstanceEnabled(instance),
    )
    .map(([id]) => ProviderInstanceId.make(id));

const invalid = (message: string) => new PluginsError({ reason: "invalid", message });

/** The folders skills go to, for the agents switched on here. */
export const skillPlaces = Effect.fn("Plugins.skillPlaces")(function* (
  settings: ServerSettings,
  accounts: ReadonlyArray<PluginAccount>,
) {
  const path = yield* Path.Path;
  const places: Array<SkillPlace> = accounts
    .filter(({ agent }) => agent === "claudeAgent")
    .map(({ id, name, others, home }) => ({
      id: `claude:${id}`,
      name: [name, ...others.map((other) => other.name)].join(", "),
      path: path.join(home, "skills"),
    }));
  const enabled = new Set(
    Object.values(deriveProviderInstanceConfigMap(settings))
      .filter(resolveProviderInstanceEnabled)
      .map(({ driver }) => String(driver)),
  );
  const readers = SHARED_FOLDER_READERS.filter((driver) => enabled.has(driver));
  if (readers.length > 0) {
    places.push({
      id: "agents",
      name: readers
        .map((driver) => PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make(driver)] ?? driver)
        .join(", "),
      path: path.join(yield* HostProcess.HomeDirectory, ".agents", "skills"),
    });
  }
  return places;
});

const AddedSkills = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    skills: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        folder: Schema.String,
        /** Tells the copy from a folder somebody put in its place later. */
        inode: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
);
const inodeOf = (ino: Option.Option<bigint>) => Option.getOrUndefined(Option.map(ino, String));
type AddedSkill = (typeof AddedSkills.Type)["skills"][number];
const decodeAdded = Schema.decodeEffect(AddedSkills);
const encodeAdded = Schema.encodeEffect(AddedSkills);

const recordFile = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join((yield* ServerConfig.ServerConfig).stateDir, "plugins", "skills.json");
});

const readAdded = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(yield* recordFile).pipe(
    Effect.flatMap(decodeAdded),
    Effect.map(({ skills }) => skills),
    Effect.orElseSucceed((): ReadonlyArray<AddedSkill> => []),
  );
});

const writeAdded = Effect.fnUntraced(function* (skills: ReadonlyArray<AddedSkill>) {
  yield* writeFileStringAtomically({
    filePath: yield* recordFile,
    contents: yield* encodeAdded({ version: 1, skills }),
  });
});

/** Whether the folder is still the one that was copied, and not a link. */
const isOwnCopy = Effect.fnUntraced(function* (skill: AddedSkill) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.gen(function* () {
    const parent = yield* fs.realPath(path.dirname(skill.folder));
    const real = yield* fs.realPath(skill.folder);
    if (real !== path.join(parent, path.basename(skill.folder))) return false;
    const { type, ino } = yield* fs.stat(real);
    return type === "Directory" && (skill.inode === undefined || inodeOf(ino) === skill.inode);
  }).pipe(Effect.orElseSucceed(() => false));
});

/** The skills in the places, one row per name. */
export const listSkills = Effect.fn("Plugins.listSkills")(function* (
  places: ReadonlyArray<SkillPlace>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const added = new Set<string>();
  for (const skill of yield* readAdded) if (yield* isOwnCopy(skill)) added.add(skill.folder);
  const found = new Map<string, InstalledSkill>();
  for (const place of places) {
    const folders = yield* fs
      .readDirectory(place.path)
      .pipe(Effect.orElseSucceed((): Array<string> => []));
    for (const name of folders.toSorted()) {
      if (name.startsWith(".")) continue;
      const file = path.join(place.path, name, "SKILL.md");
      const info = yield* fs.stat(file).pipe(Effect.orElseSucceed(() => undefined));
      if (info?.type !== "File" || Number(info.size) > MAX_SKILL_BYTES) continue;
      const text = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
      const description = textOf((yield* readFrontmatter(text)).description)
        ?.replace(/\s+/g, " ")
        .slice(0, DESCRIPTION_MAX_CHARS);
      const before = found.get(name);
      const shown = before?.description ?? description;
      found.set(name, {
        name,
        ...(shown === undefined ? {} : { description: shown }),
        places: [...(before?.places ?? []), place.id],
        addedHere: before?.addedHere === true || added.has(path.join(place.path, name)),
      });
    }
  }
  return [...found.values()].toSorted((left, right) => (left.name < right.name ? -1 : 1));
});

interface SkillFile {
  /** From the skill's folder. */
  readonly path: string;
  readonly real: string;
  readonly program: boolean;
}

/** Reads a skill folder and refuses one that can't be copied whole. */
const readSkillFolder = Effect.fnUntraced(function* (written: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = expandHomePath(written.trim(), yield* HostProcess.HomeDirectory);
  if (!path.isAbsolute(folder)) {
    return yield* invalid("Enter the whole path of the folder, from / or ~.");
  }
  const root = yield* fs
    .realPath(folder)
    .pipe(Effect.mapError(() => invalid("There is no folder at this path.")));
  const top = yield* fs
    .stat(root)
    .pipe(Effect.mapError(() => invalid("This folder can't be read.")));
  if (top.type !== "Directory") return yield* invalid("This is a file. Choose the skill's folder.");

  const files: Array<SkillFile> = [];
  let bytes = 0;
  const queue = [""];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const names = yield* fs
      .readDirectory(path.join(root, next))
      .pipe(Effect.mapError(() => invalid("A folder inside it can't be read.")));
    for (const name of names.toSorted()) {
      if (LEFT_OUT.has(name)) continue;
      const relative = next === "" ? name : path.join(next, name);
      const place = path.join(root, relative);
      const real = yield* fs
        .realPath(place)
        .pipe(Effect.mapError(() => invalid(`"${relative}" is a link to something that is gone.`)));
      if (!isInside(path, root, real)) {
        return yield* invalid(`"${relative}" is a link to a place outside of the folder.`);
      }
      const info = yield* fs
        .stat(real)
        .pipe(Effect.mapError(() => invalid(`"${relative}" can't be read.`)));
      if (info.type === "Directory") {
        if (real !== place) return yield* invalid(`"${relative}" is a link to a folder.`);
        queue.push(relative);
        // Folders count too, so a tree of empty ones ends.
        if (queue.length > MAX_FILES) return yield* invalid("It has more than 500 folders.");
        continue;
      }
      if (info.type !== "File") return yield* invalid(`"${relative}" is not a normal file.`);
      bytes += Number(info.size);
      files.push({
        path: relative,
        real,
        program: (info.mode & 0o111) !== 0 || SCRIPTS.test(name),
      });
      if (files.length > MAX_FILES) return yield* invalid("It has more than 500 files.");
      if (bytes > MAX_BYTES) return yield* invalid("It is bigger than 20 MB.");
    }
  }
  const main = files.find((file) => file.path === "SKILL.md");
  if (main === undefined) return yield* invalid("There is no SKILL.md in this folder.");
  const text = yield* fs
    .readFileString(main.real)
    .pipe(Effect.mapError(() => invalid("Its SKILL.md can't be read.")));
  const header = yield* readFrontmatter(text);
  const name = textOf(header.name);
  if (name === undefined) return yield* invalid("Its SKILL.md has no name at the top.");
  if (name.length > 64 || !NAME.test(name)) {
    return yield* invalid(
      "Its name can have small letters, digits and single dashes, at most 64 characters.",
    );
  }
  const description = textOf(header.description)?.replace(/\s+/g, " ");
  if (description === undefined) {
    return yield* invalid("Its SKILL.md has no description at the top.");
  }
  return { name, description: description.slice(0, DESCRIPTION_MAX_CHARS), files };
});

const isTaken = Effect.fnUntraced(function* (place: SkillPlace, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Listed, not looked up: a broken link holds the name too.
  const names = yield* fs
    .readDirectory(place.path)
    .pipe(Effect.orElseSucceed((): Array<string> => []));
  return names.some((one) => path.basename(one).toLowerCase() === name);
});

export const checkSkill = Effect.fn("Plugins.checkSkill")(function* (
  folder: string,
  places: ReadonlyArray<SkillPlace>,
) {
  const { name, description, files } = yield* readSkillFolder(folder);
  const taken = yield* Effect.filter(places, (place) => isTaken(place, name));
  return {
    name,
    description,
    files: files.length,
    programs: files.filter(({ program }) => program).map((file) => file.path),
    taken: taken.map(({ id }) => id),
  } satisfies PluginsSkillCheck;
});

/** Copies the folder into each place, whole or not at all. */
export const addSkill = Effect.fn("Plugins.addSkill")(function* (
  folder: string,
  places: ReadonlyArray<SkillPlace>,
  wanted: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const skill = yield* readSkillFolder(folder);
  const results: Array<PluginsChangeResult["results"][number]> = [];
  for (const id of new Set(wanted)) {
    const place = places.find((one) => one.id === id);
    if (place === undefined) {
      results.push({ ok: false, message: "This place is not there any more." });
      continue;
    }
    if (yield* isTaken(place, skill.name)) {
      results.push({
        ok: false,
        message: `${place.name} already has a skill named ${skill.name}.`,
      });
      continue;
    }
    const target = path.join(place.path, skill.name);
    const copied = yield* Effect.gen(function* () {
      yield* fs.makeDirectory(place.path, { recursive: true });
      // Beside its place, so the last step is one rename: no agent sees half a skill.
      const temporary = yield* fs.makeTempDirectoryScoped({
        directory: place.path,
        prefix: ".meshrouter-skill-",
      });
      const copy = path.join(temporary, skill.name);
      yield* fs.makeDirectory(copy);
      for (const file of skill.files) {
        const to = path.join(copy, file.path);
        yield* fs.makeDirectory(path.dirname(to), { recursive: true });
        yield* fs.copyFile(file.real, to);
      }
      yield* fs.rename(copy, target);
      return inodeOf((yield* fs.stat(target)).ino);
    }).pipe(
      Effect.scoped,
      Effect.map((inode) => ({ inode })),
      Effect.orElseSucceed(() => undefined),
    );
    if (copied === undefined) {
      results.push({ ok: false, message: `It could not be copied for ${place.name}.` });
      continue;
    }
    yield* writeAdded([
      ...(yield* readAdded).filter((one) => one.folder !== target),
      {
        name: skill.name,
        folder: target,
        ...(copied.inode === undefined ? {} : { inode: copied.inode }),
      },
    ]).pipe(
      Effect.catch(() =>
        Effect.logWarning("A copied skill could not be noted, so this page can't remove it later."),
      ),
    );
    results.push({ ok: true });
  }
  return { name: skill.name, results };
});

/** Deletes the copies made here, and nothing else of that name. */
export const removeSkill = Effect.fn("Plugins.removeSkill")(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const added = yield* readAdded;
  const own = added.filter((skill) => skill.name === name);
  if (own.length === 0) {
    return yield* new PluginsError({
      reason: "not-found",
      message: "This skill was not added from here, so it can't be removed from here.",
    });
  }
  const results: Array<PluginsChangeResult["results"][number]> = [];
  const gone = new Set<string>();
  for (const skill of own) {
    if (yield* isOwnCopy(skill)) {
      const removed = yield* fs.remove(skill.folder, { recursive: true }).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (!removed) {
        results.push({ ok: false, message: "Its folder could not be deleted." });
        continue;
      }
    }
    // Deleted or replaced by hand: what is there now isn't ours.
    gone.add(skill.folder);
    results.push({ ok: true });
  }
  yield* writeAdded(added.filter((skill) => !gone.has(skill.folder))).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Could not save the list of added skills", { cause }),
    ),
    Effect.mapError(
      () => new PluginsError({ reason: "failed", message: "The change could not be saved." }),
    ),
  );
  return { name, results };
});
