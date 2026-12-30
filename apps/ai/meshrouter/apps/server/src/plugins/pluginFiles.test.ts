import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import * as ProcessRunner from "../processRunner.ts";
import {
  folderPluginFiles,
  PluginGitProtocols,
  readPluginContents,
  withGitPluginFiles,
  withoutSecrets,
} from "./pluginFiles.ts";
import { makeTestHome, writeFiles } from "./pluginsTestHome.ts";

const layerFiles = ProcessRunner.layer.pipe(Layer.provideMerge(NodeServices.layer));

const exampleContents = (ran: string) => ({
  complete: true,
  hooks: [
    { event: "Stop", command: "https://hooks.example.com/stop?token=…" },
    { event: "SessionStart", command: `touch ${ran}` },
  ],
  mcpServers: [
    {
      name: "notes",
      runs: "${CLAUDE_PLUGIN_ROOT}/bin/notes --serve --api-key …",
      local: true,
    },
    { name: "board", runs: "https://board.example.com/mcp", local: false },
  ],
  lspServers: [{ name: "example", runs: "example-lsp --stdio" }],
  programs: ["example-watch", "bin/notes"],
  skills: [{ name: "tidy", description: "Tidies: all notes" }],
  commands: [{ name: "add", description: "Adds a note" }, { name: "board:open" }],
  agents: [{ name: "helper", description: "Helps" }],
  options: [
    {
      name: "region",
      title: "Region",
      description: "Where notes are kept",
      type: "string",
      required: true,
      secret: false,
      choices: ["north", "south"],
    },
    {
      name: "api_token",
      title: "Token",
      description: "Signs in",
      type: "string",
      required: true,
      secret: true,
    },
  ],
});

it.effect(
  "reads what a plugin in a folder brings, without its secrets and without running it",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { market, ran } = yield* makeTestHome();
      const contents = yield* readPluginContents(yield* folderPluginFiles(market, "plugins/notes"));
      assert.deepEqual(contents, exampleContents(ran) as typeof contents);
      assert.notInclude(JSON.stringify(contents), "made-up");
      assert.isFalse(yield* fs.exists(ran));
    }).pipe(Effect.scoped, Effect.provide(layerFiles)),
);

it.effect("says when it can't see everything", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { market, root } = yield* makeTestHome();
    const read = (
      files: Record<string, unknown>,
      change: (plugin: string) => Effect.Effect<void, PlatformError.PlatformError> = () =>
        Effect.void,
    ) =>
      Effect.gen(function* () {
        const plugin = path.join(market, "plugins", "odd");
        yield* fs.remove(plugin, { recursive: true, force: true });
        yield* writeFiles(plugin, { "plugin.json": { name: "odd" }, ...files });
        yield* change(plugin);
        return yield* readPluginContents(yield* folderPluginFiles(market, "plugins/odd"));
      });
    yield* writeFiles(root, {
      "outside/SKILL.md": "---\nname: outside\ndescription: Secret\n---\n",
    });

    assert.isTrue((yield* read({ "README.md": "Hello" })).complete);
    const linked = yield* read({ "skills/own/SKILL.md": "---\nname: own\n---\n" }, (plugin) =>
      fs.symlink(path.join(root, "outside"), path.join(plugin, "skills", "linked")),
    );
    assert.isFalse(linked.complete);
    assert.deepStrictEqual(linked.skills, [{ name: "own" }]);
    assert.isFalse((yield* read({ "hooks/hooks.json": `"${"x".repeat(256 * 1024)}"` })).complete);
    assert.isFalse((yield* read({ ".mcp.json": "{ not json" })).complete);
    assert.isFalse((yield* read({ "plugin.json": "{ not json" })).complete);
    assert.isFalse(
      (yield* read({ "plugin.json": { hooks: "../../outside/hooks.json" } })).complete,
    );

    const error = yield* folderPluginFiles(market, "../outside").pipe(Effect.flip);
    assert.strictEqual(error.reason, "failed");
  }).pipe(Effect.scoped, Effect.provide(layerFiles)),
);

it.effect("reads the parts a marketplace declares in the plugin's place", () =>
  Effect.gen(function* () {
    const { market } = yield* makeTestHome();
    yield* writeFiles(market, { "plugins/bare/tools/one/SKILL.md": "---\nname: one\n---\n" });
    const contents = yield* readPluginContents(yield* folderPluginFiles(market, "plugins/bare"), {
      skills: ["./tools"],
      mcpServers: { notes: { command: "notes" } },
    });
    assert.deepStrictEqual(contents.skills, [{ name: "one" }]);
    assert.deepStrictEqual(contents.mcpServers, [{ name: "notes", runs: "notes", local: true }]);
  }).pipe(Effect.scoped, Effect.provide(layerFiles)),
);

it.live("reads one commit of a repository, and leaves nothing behind", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const runner = yield* ProcessRunner.ProcessRunner;
    const { market, root, home, ran } = yield* makeTestHome();
    const git = (...args: ReadonlyArray<string>) =>
      runner
        .run({
          command: "git",
          args: ["-c", "user.name=Example", "-c", "user.email=owner@example.com", ...args],
          cwd: market,
          env: { HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
        })
        .pipe(Effect.map(({ stdout }) => stdout.trim()));
    const plugin = path.join(market, "plugins", "notes");
    yield* writeFiles(plugin, { "bin/large": "x".repeat(300 * 1024) });
    yield* git("init", "--quiet");
    yield* git("add", ".");
    yield* git("commit", "--quiet", "-m", "First");
    const commit = yield* git("rev-parse", "HEAD");
    // Not the newest commit: what the person looked at is what counts.
    yield* writeFiles(plugin, { "skills/later/SKILL.md": "---\nname: later\n---\n" });
    yield* git("add", ".");
    yield* git("commit", "--quiet", "-m", "Second");
    yield* git("config", "uploadpack.allowFilter", "true");
    yield* git("config", "uploadpack.allowAnySHA1InWant", "true");

    const temporary = path.join(root, "temporary");
    yield* fs.makeDirectory(temporary);
    const files = FileSystem.make({
      ...fs,
      makeTempDirectoryScoped: (options) =>
        fs.makeTempDirectoryScoped({ ...options, directory: temporary }),
    });
    const location = { url: `file://${market}`, path: "plugins/notes", commit };
    const read = withGitPluginFiles(location, (found, at) =>
      Effect.map(readPluginContents(found), (contents) => ({ contents, at })),
    ).pipe(Effect.provideService(FileSystem.FileSystem, files));

    const { contents, at } = yield* read.pipe(Effect.provideService(PluginGitProtocols, "file"));
    const expected = exampleContents(ran);
    assert.strictEqual(at, commit);
    assert.deepEqual(contents, {
      ...expected,
      programs: ["example-watch", "bin/large", "bin/notes"],
    } as typeof contents);
    assert.isFalse(yield* fs.exists(ran));
    assert.deepStrictEqual(yield* fs.readDirectory(temporary), []);

    // Outside of this test only https is fetched.
    assert.strictEqual((yield* read.pipe(Effect.flip)).reason, "failed");
  }).pipe(Effect.scoped, Effect.provide(layerFiles)),
);

it("takes written secrets out of command lines, and leaves references", () => {
  const lines = {
    "run --token made-up": "run --token …",
    "run --api-key=made-up --fast": "run --api-key=… --fast",
    'run --password "made up" end': "run --password … end",
    "NOTES_TOKEN=made-up run": "NOTES_TOKEN=… run",
    "curl -H 'Authorization: Bearer made-up'": "curl -H 'Authorization: Bearer …'",
    "run --token ${NOTES_TOKEN}": "run --token ${NOTES_TOKEN}",
    "run --token --fast": "run --token --fast",
    "https://me:made-up@example.com/a": "https://example.com/a",
    "https://example.com/a?key=made-up&b=1": "https://example.com/a?key=…&b=1",
    "run sk-madeupmadeupmadeup": "run …",
  };
  for (const [line, shown] of Object.entries(lines)) {
    assert.strictEqual(withoutSecrets(line), shown);
  }
});
