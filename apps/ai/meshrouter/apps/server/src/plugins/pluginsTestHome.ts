/** A temporary home for tests, with a made-up marketplace. Never the real one. */
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as NodeOS from "node:os";

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export const writeFiles = Effect.fnUntraced(function* (
  root: string,
  files: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, typeof contents === "string" ? contents : toJson(contents));
  }
});

/** One plugin with a part of every kind. `ran` would appear if anything of it was started. */
const examplePlugin = (ran: string): Readonly<Record<string, unknown>> => ({
  ".claude-plugin/plugin.json": {
    name: "example-notes",
    version: "1.0.0",
    description: "Keeps example notes",
    hooks: { SessionStart: [{ hooks: [{ type: "command", command: `touch ${ran}` }] }] },
    userConfig: {
      region: {
        type: "string",
        title: "Region",
        description: "Where notes are kept",
        required: true,
        options: ["north", "south"],
      },
      api_token: {
        type: "string",
        title: "Token",
        description: "Signs in",
        sensitive: true,
        required: true,
      },
    },
  },
  "hooks/hooks.json": {
    hooks: {
      Stop: [{ hooks: [{ type: "http", url: "https://hooks.example.com/stop?token=made-up" }] }],
    },
  },
  ".mcp.json": {
    mcpServers: {
      notes: {
        command: "${CLAUDE_PLUGIN_ROOT}/bin/notes",
        args: ["--serve", "--api-key", "made-up-argument-secret"],
        env: { NOTES_KEY: "made-up-env-secret" },
      },
      board: { type: "http", url: "https://user:made-up-password@board.example.com/mcp" },
    },
  },
  ".lsp.json": { example: { command: "example-lsp", args: ["--stdio"] } },
  "monitors/monitors.json": [{ name: "watch", command: "example-watch" }],
  "bin/notes": `#!/bin/sh\ntouch ${ran}\n`,
  "skills/tidy/SKILL.md": "---\nname: tidy\ndescription: Tidies: all notes\n---\nTidy.\n",
  "skills/tidy/more/SKILL.md": "---\nname: not-a-skill\n---\n",
  "commands/add.md": "---\ndescription: Adds a note\n---\nAdd.\n",
  "commands/board/open.md": "Open the board.\n",
  "agents/helper.md": "---\nname: helper\ndescription: Helps\n---\nHelp.\n",
});

export const makeTestHome = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "meshrouter-plugins-" }),
  );
  const home = path.join(root, "home");
  if (home === NodeOS.homedir()) return yield* Effect.die("A test must not use the real home.");
  const claudeHome = path.join(home, ".claude");
  const codexHome = path.join(home, ".codex");
  const market = path.join(root, "market");
  const ran = path.join(root, "ran");
  yield* fs.makeDirectory(claudeHome, { recursive: true });
  yield* fs.makeDirectory(codexHome, { recursive: true });
  yield* writeFiles(market, {
    ".claude-plugin/marketplace.json": {
      name: "example-tools",
      owner: { name: "Example Owner" },
      plugins: [
        {
          name: "example-notes",
          source: "./plugins/notes",
          category: "productivity",
          author: { name: "Example Owner" },
          homepage: "https://notes.example.com",
        },
        { name: "example-built", source: { source: "command", command: `touch ${ran}` } },
      ],
    },
  });
  yield* writeFiles(path.join(market, "plugins", "notes"), examplePlugin(ran));
  return { root, home, claudeHome, codexHome, market, ran };
});
export type TestHome = Effect.Success<ReturnType<typeof makeTestHome>>;

/** Runs with the test's home in place of the person's, for everything started too. */
export const withTestHome =
  ({ home, claudeHome, codexHome }: TestHome) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, {
        ...process.env,
        HOME: home,
        CLAUDE_CONFIG_DIR: claudeHome,
        CODEX_HOME: codexHome,
      }),
    );
