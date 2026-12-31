import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { OLD_FOLDER } from "@meshrouter/contracts/legacyNames";
import { FOLDER } from "@meshrouter/contracts/names";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import * as SessionTypes from "./sessionTypes.ts";

const layerTest = ServerConfig.layerTest(process.cwd(), { prefix: "session-types-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

const seed = Effect.fn("test.seed")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const project = yield* fs.makeTempDirectoryScoped();
  const outside = yield* fs.makeTempDirectoryScoped();
  const computerDir = path.join(baseDir, "session-types");
  const projectDir = path.join(project, FOLDER, "session-types");
  yield* fs.makeDirectory(computerDir, { recursive: true });
  yield* fs.makeDirectory(projectDir, { recursive: true });
  return {
    project,
    outside,
    writeComputer: (name: string, text: string) =>
      fs.writeFileString(path.join(computerDir, name), text),
    writeProject: (name: string, text: string) =>
      fs.writeFileString(path.join(projectDir, name), text),
    writeOutside: (name: string, text: string) =>
      fs.writeFileString(path.join(outside, name), text),
    linkIntoProject: (name: string) =>
      fs.symlink(path.join(outside, name), path.join(projectDir, name)),
  };
});

it.layer(layerTest)("session type files", (it) => {
  it.effect("reads a project's old folder too, and the new one wins for the same file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const files = yield* seed();
      const older = path.join(files.project, OLD_FOLDER, "session-types");
      yield* fs.makeDirectory(older, { recursive: true });
      yield* fs.writeFileString(path.join(older, "review.md"), "---\nname: Old\n---\nOld.");
      yield* fs.writeFileString(path.join(older, "plan.md"), "---\nname: Plan\n---\nPlan.");
      yield* files.writeProject("review.md", "---\nname: New\n---\nNew.");
      const listed = yield* SessionTypes.listCustomSessionTypes(files.project);
      assert.sameMembers(
        listed.types.filter(({ source }) => source === "project").map(({ name }) => name),
        ["New", "Plan"],
      );
    }),
  );

  it.effect(
    "lists a person's files from the computer and the project, and names the bad ones",
    () =>
      Effect.gen(function* () {
        const files = yield* seed();
        yield* files.writeComputer(
          "review.md",
          "---\nname: Careful review\ndescription: Reads twice: once for bugs\n---\n\nRead the diff twice.\n",
        );
        yield* files.writeComputer("bare.md", "Only instructions.");
        yield* files.writeComputer("notes.txt", "Not a session type.");
        yield* files.writeComputer("empty.md", "---\nname: Empty\n---\n");
        yield* files.writeProject(
          "review.md",
          "---\nname: Project review\n---\nFollow the project.",
        );
        yield* files.writeOutside("secret.md", "Do not read me.");
        yield* files.linkIntoProject("secret.md");

        const listed = yield* SessionTypes.listCustomSessionTypes(files.project);
        assert.deepEqual(listed.types, [
          { id: "computer:bare", name: "bare", source: "computer" },
          {
            id: "computer:review",
            name: "Careful review",
            description: "Reads twice: once for bugs",
            source: "computer",
          },
          { id: "project:review", name: "Project review", source: "project" },
        ]);
        assert.lengthOf(listed.problems, 2);
        assert.match(listed.problems[0]!.path, /empty\.md$/);
        assert.equal(listed.problems[0]!.source, "computer");
        assert.match(listed.problems[1]!.path, /secret\.md$/);
        assert.equal(listed.problems[1]!.source, "project");

        assert.deepEqual(yield* SessionTypes.resolveSessionType("project:review", files.project), {
          name: "Project review",
          instructions: "Follow the project.",
        });
        assert.isUndefined(yield* SessionTypes.resolveSessionType("project:review", null));
        assert.isUndefined(yield* SessionTypes.resolveSessionType("project:secret", files.project));
        assert.isUndefined(yield* SessionTypes.sessionTypeProblem("research", null));
        assert.include(
          (yield* SessionTypes.sessionTypeProblem("reserch", files.project)) ?? "",
          "orchestrate, computer:bare",
        );
      }).pipe(Effect.scoped),
  );
});
