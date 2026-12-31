import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { readClaudeLibrary } from "./claudePlugins.ts";
import type { PluginAccount } from "./pluginAccounts.ts";
import { makeTestHome, withTestHome, writeFiles } from "./pluginsTestHome.ts";

const layerClaude = ProcessRunner.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "meshrouter-claude-" })),
  Layer.provideMerge(NodeServices.layer),
);
const REVIEWED = "c".repeat(40);

/** Reads the library with these caches beside Claude Code's plugins. */
const readWith = Effect.fnUntraced(function* (caches: Readonly<Record<string, unknown>>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* makeTestHome();
  const command = path.join(home.root, "claude");
  const mock = path.join(import.meta.dirname, "../provider/testFixtures/claudePluginsMock.mjs");
  yield* writeFiles(home.root, { claude: `#!/bin/sh\nexec node "${mock}" "$@"\n` });
  yield* fs.chmod(command, 0o755);
  yield* writeFiles(home.claudeHome, {
    "state.json": {
      markets: { "example-tools": { source: home.market, folder: home.market } },
      plugins: {},
      saved: {},
    },
    "behaviour.json": {
      available: [
        {
          name: "example-boards",
          marketplaceName: "anthropic-plugin-directory",
          description: "Shows boards",
          source: { source: "url", url: "https://github.com/example/boards.git", sha: REVIEWED },
        },
      ],
    },
  });
  yield* writeFiles(path.join(home.claudeHome, "plugins"), caches);
  const account: PluginAccount = {
    id: ProviderInstanceId.make("claudeAgent"),
    agent: "claudeAgent",
    name: "Claude",
    others: [],
    home: home.claudeHome,
    command,
    launchArgs: "",
    environment: {
      ...process.env,
      HOME: home.home,
      CLAUDE_CONFIG_DIR: home.claudeHome,
    },
  };
  return yield* readClaudeLibrary([account]).pipe(withTestHome(home));
});

const catalog = {
  version: 1,
  catalog: {
    installs_generated_at: "2026-12-25T00:00:00Z",
    marketplace_sha: "d".repeat(40),
    plugins: {
      "example-calendar@claude-plugins-official": {
        unique_installs: 1_200,
        last_updated: "2026-12-20T00:00:00+00:00",
        components: { mcpServers: ["calendar"], skills: [{ name: "plan" }], hooks: ["Stop"] },
        marketplace_entry: {
          name: "example-calendar",
          description: "Plans days",
          author: { name: "Example Owner" },
          source: "./plugins/calendar",
        },
      },
    },
  },
};
const directory = {
  schemaVersion: 2,
  entryNames: { listing_1: "example-boards" },
  listings: [
    {
      id: "listing_1",
      name: "Example Boards",
      publisher: { name: "Boards Owner" },
      updated_time: "2026-12-21T00:00:00Z",
      links: { documentation: "https://boards.example.com/docs" },
    },
  ],
};

it.live("puts the marketplaces, the official list and the directory together", () =>
  Effect.gen(function* () {
    const library = yield* readWith({
      "plugin-catalog-cache.json": catalog,
      "plugin-directory-cache-v2.json": directory,
    });
    const entries = new Map(library.entries.map((entry) => [entry.pluginId, entry]));
    assert.strictEqual(library.installsAsOf, "2026-12-25T00:00:00.000Z");
    assert.strictEqual(entries.size, 4);
    const notes = entries.get("example-notes@example-tools")!;
    assert.strictEqual(notes.version, "1.0.0");
    assert.strictEqual(notes.description, "Keeps example notes");
    assert.strictEqual(entries.get("example-built@example-tools")!.blocked, "command");

    const calendar = entries.get("example-calendar@claude-plugins-official")!;
    assert.strictEqual(calendar.installs, 1_200);
    assert.strictEqual(calendar.updatedAt, "2026-12-20T00:00:00.000Z");
    assert.sameMembers([...calendar.parts!], ["mcp", "skills", "hooks"]);
    assert.strictEqual(calendar.addFrom, "anthropics/claude-plugins-official");
    assert.deepStrictEqual(calendar.location, {
      type: "git",
      url: "https://github.com/anthropics/claude-plugins-official",
      path: "plugins/calendar",
      commit: "d".repeat(40),
    });

    const boards = entries.get("example-boards@anthropic-plugin-directory")!;
    assert.strictEqual(boards.title, "Example Boards");
    assert.strictEqual(boards.publisher, "Boards Owner");
    assert.strictEqual(boards.commit, REVIEWED);
    assert.isTrue(boards.directory);
    assert.isUndefined(boards.addFrom);
  }).pipe(Effect.scoped, Effect.provide(layerClaude)),
);

const CACHES: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
  ["missing", {}],
  ["broken", { "plugin-catalog-cache.json": "{", "plugin-directory-cache-v2.json": "" }],
  [
    "of another shape",
    {
      "plugin-catalog-cache.json": { catalog: { plugins: { a: 1, "b@c": { components: 4 } } } },
      "plugin-directory-cache-v2.json": { listings: "none", entryNames: [] },
    },
  ],
];
it.live.each(CACHES)("still lists what Claude Code says when its caches are %s", ([, caches]) =>
  Effect.gen(function* () {
    const library = yield* readWith(caches);
    assert.sameMembers(
      library.entries.map(({ pluginId }) => pluginId),
      [
        "example-notes@example-tools",
        "example-built@example-tools",
        "example-boards@anthropic-plugin-directory",
      ],
    );
  }).pipe(Effect.scoped, Effect.provide(layerClaude)),
);
