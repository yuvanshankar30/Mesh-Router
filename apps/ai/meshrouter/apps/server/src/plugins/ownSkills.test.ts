import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { SkillPlace } from "@meshrouter/contracts/plugins";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { addSkill, checkSkill, listSkills, removeSkill } from "./ownSkills.ts";
import { makeTestHome, withTestHome, writeFiles } from "./pluginsTestHome.ts";

const layerSkills = ServerConfig.layerTest(process.cwd(), { prefix: "meshrouter-skills-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const SKILL = "---\nname: example-tidy\ndescription: Tidies example notes\n---\nTidy.\n";

const withSkill = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* makeTestHome();
  const folder = path.join(home.root, "my-skill");
  yield* writeFiles(folder, {
    "SKILL.md": SKILL,
    "scripts/run.sh": "echo hi\n",
    "notes/help.md": "Help\n",
    ".git/HEAD": "ref: refs/heads/main\n",
  });
  const places: ReadonlyArray<SkillPlace> = [
    { id: "claude", name: "Claude", path: path.join(home.claudeHome, "skills") },
    { id: "agents", name: "Codex", path: path.join(home.home, ".agents", "skills") },
  ];
  return { ...home, folder, places };
});

it.effect("copies a skill whole to each place and removes only its own copies", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { folder, places } = yield* withSkill;
    yield* writeFiles(places[1]!.path, { "by-hand/SKILL.md": "---\nname: by-hand\n---\n" });
    assert.deepStrictEqual(yield* checkSkill(folder, places), {
      name: "example-tidy",
      description: "Tidies example notes",
      files: 3,
      programs: ["scripts/run.sh"],
      taken: [],
    });
    const added = yield* addSkill(folder, places, ["claude", "agents"]);
    assert.deepStrictEqual(added.results, [{ ok: true }, { ok: true }]);
    const copy = path.join(places[0]!.path, "example-tidy");
    assert.strictEqual(yield* fs.readFileString(path.join(copy, "scripts/run.sh")), "echo hi\n");
    assert.isFalse(yield* fs.exists(path.join(copy, ".git")));
    // Nothing half done stays beside it.
    assert.deepStrictEqual(yield* fs.readDirectory(places[0]!.path), ["example-tidy"]);
    assert.deepStrictEqual(
      (yield* listSkills(places)).map(({ name, places: where, addedHere }) => [
        name,
        where,
        addedHere,
      ]),
      [
        ["by-hand", ["agents"], false],
        ["example-tidy", ["claude", "agents"], true],
      ],
    );

    // Somebody put another skill in the place of one copy.
    const other = path.join(places[1]!.path, "example-tidy");
    yield* fs.rename(other, `${other}-old`);
    yield* writeFiles(other, { "SKILL.md": SKILL });
    yield* removeSkill("example-tidy");
    assert.isFalse(yield* fs.exists(copy));
    assert.isTrue(yield* fs.exists(path.join(other, "SKILL.md")));
    assert.isTrue(yield* fs.exists(path.join(folder, "SKILL.md")));
    assert.strictEqual((yield* removeSkill("by-hand").pipe(Effect.flip)).reason, "not-found");
  }).pipe(Effect.scoped, Effect.provide(layerSkills)),
);

it.effect("never copies over a skill that is there", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { folder, places } = yield* withSkill;
    yield* writeFiles(places[0]!.path, { "example-tidy/SKILL.md": "Mine" });
    assert.deepStrictEqual((yield* checkSkill(folder, places)).taken, ["claude"]);
    const { results } = yield* addSkill(folder, places, ["claude", "agents", "nowhere"]);
    assert.deepStrictEqual(
      results.map(({ ok }) => ok),
      [false, true, false],
    );
    assert.strictEqual(
      yield* fs.readFileString(path.join(places[0]!.path, "example-tidy", "SKILL.md")),
      "Mine",
    );
  }).pipe(Effect.scoped, Effect.provide(layerSkills)),
);

it.effect("refuses a folder it can't copy whole, in plain words", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* withSkill;
    const { root, folder, places } = home;
    const refused = (at: string) =>
      checkSkill(at, places).pipe(
        withTestHome(home),
        Effect.flip,
        Effect.map(({ reason, message }) => {
          assert.strictEqual(reason, "invalid");
          return message;
        }),
      );
    const withText = Effect.fnUntraced(function* (text: string) {
      const at = path.join(root, "other-skill");
      yield* writeFiles(at, { "SKILL.md": text });
      return yield* refused(at);
    });
    assert.include(yield* refused("relative/folder"), "whole path");
    assert.include(yield* refused("~/nothing-here"), "no folder");
    assert.include(yield* refused(path.join(folder, "SKILL.md")), "a file");
    assert.include(yield* refused(path.join(folder, "notes")), "no SKILL.md");
    assert.include(yield* withText("Just text"), "no name");
    assert.include(yield* withText("---\nname: Bad--Name\ndescription: x\n---\n"), "small letters");
    assert.include(yield* withText("---\nname: ../up\ndescription: x\n---\n"), "small letters");
    assert.include(yield* withText("---\nname: fine\n---\n"), "no description");

    yield* fs.symlink(path.join(root, "market"), path.join(folder, "outside"));
    assert.include(yield* refused(folder), "outside of the folder");
    yield* fs.remove(path.join(folder, "outside"));
    yield* fs.symlink(path.join(folder, "notes", "help.md"), path.join(folder, "help.md"));
    assert.strictEqual((yield* checkSkill(folder, places)).files, 4);
    yield* writeFiles(
      path.join(folder, "many"),
      Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`${index}.txt`, ""])),
    );
    assert.include(yield* refused(folder), "500 files");
  }).pipe(Effect.scoped, Effect.provide(layerSkills)),
);
