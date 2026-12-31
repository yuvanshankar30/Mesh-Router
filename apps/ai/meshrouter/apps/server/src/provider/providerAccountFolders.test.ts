import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import { symlinksSupported } from "@meshrouter/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import {
  inheritedTerminalCredentialNames,
  withProviderAccountFolder,
} from "./providerAccountFolders.ts";

const instance = (
  driver: string,
  extra: Partial<ProviderInstanceConfig> = {},
): ProviderInstanceConfig => ({ driver: ProviderDriverKind.make(driver), ...extra });

const config = (value: ProviderInstanceConfig) => value.config as Record<string, string>;
const variable = (value: ProviderInstanceConfig, name: string) =>
  value.environment?.find((entry) => entry.name === name)?.value as string;

// A stand-in home with the files a first account would have.
const makeHarness = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "account-home-" });
  const stateDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "account-state-" });
  const write = Effect.fnUntraced(function* (file: string) {
    yield* fileSystem.makeDirectory(path.dirname(path.join(home, file)), { recursive: true });
    yield* fileSystem.writeFileString(path.join(home, file), file);
  });
  yield* write(".claude/skills/one/SKILL.md");
  yield* write(".claude/CLAUDE.md");
  yield* write(".claude/settings.json");
  yield* write(".pi/agent/prompts/one.md");
  yield* write(".local/share/mise/tool");
  yield* write(".local/share/opencode/auth.json");
  const add = (
    instanceId: string,
    next: ProviderInstanceConfig,
    providerInstances: Record<string, ProviderInstanceConfig> = {},
    operation: "create" | "upsert" = "create",
    lockedInstanceFields?: Record<string, ReadonlyArray<string>>,
  ) =>
    withProviderAccountFolder({
      settings: { providerInstances },
      mutation: { operation, instanceId: ProviderInstanceId.make(instanceId), instance: next },
      stateDir,
      lockedInstanceFields,
    }).pipe(
      Effect.map((mutation) => (mutation.operation === "remove" ? next : mutation.instance)),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, {}),
    );
  return { fileSystem, path, home, stateDir, add };
});

it.layer(NodeServices.layer)("provider account folders", (it) => {
  it.effect("gives a second Claude account its own private folder with the shared parts", () =>
    Effect.gen(function* () {
      const { fileSystem, path, stateDir, add } = yield* makeHarness;
      const added = yield* add("claude_work", instance("claudeAgent"));
      const folder = config(added).homePath!;
      assert.strictEqual(
        path.dirname(folder),
        path.join(stateDir, "provider-accounts", "claudeAgent"),
      );
      if ((yield* HostProcess.Platform) !== "win32") {
        assert.strictEqual((yield* fileSystem.stat(folder)).mode & 0o777, 0o700);
      }
      if (symlinksSupported) {
        // `commands` and `agents` don't exist there, and settings are not shared.
        assert.deepStrictEqual((yield* fileSystem.readDirectory(folder)).toSorted(), [
          "CLAUDE.md",
          "skills",
        ]);
        assert.strictEqual(
          yield* fileSystem.readFileString(path.join(folder, "skills", "one", "SKILL.md")),
          ".claude/skills/one/SKILL.md",
        );
      }
      const other = yield* add("claude_work", instance("claudeAgent"));
      assert.notStrictEqual(config(other).homePath, folder);
    }),
  );

  it.effect("sets the sign-in folder of Codex, OpenCode and Pi", () =>
    Effect.gen(function* () {
      const { fileSystem, path, add } = yield* makeHarness;
      const codex = yield* add("codex_work", instance("codex", { config: { enabled: true } }));
      assert.include(config(codex).shadowHomePath, path.join("provider-accounts", "codex"));

      // The first account of each, which the new one must not share a sign-in with.
      const first = { opencode: instance("opencode"), pi: instance("pi") };
      const openCode = yield* add("opencode_work", instance("opencode"), first);
      const data = variable(openCode, "XDG_DATA_HOME");
      assert.include(data, path.join("provider-accounts", "opencode"));
      assert.strictEqual(path.basename(variable(openCode, "XDG_STATE_HOME")), "state");
      // Other tools' data stays reachable; OpenCode's own does not.
      assert.deepStrictEqual(
        yield* fileSystem.readDirectory(data),
        symlinksSupported ? ["mise"] : [],
      );

      const pi = yield* add("pi_work", instance("pi"), first);
      const agent = variable(pi, "PI_CODING_AGENT_DIR");
      assert.include(agent, path.join("provider-accounts", "pi"));
      if (symlinksSupported) {
        assert.include(yield* fileSystem.readDirectory(agent), "prompts");
      }
    }),
  );

  it.effect("shares Pi's settings and installed packages, including ones added later", () =>
    Effect.gen(function* () {
      if (!symlinksSupported) return;
      const { fileSystem, path, home, add } = yield* makeHarness;
      const source = path.join(home, ".pi", "agent");
      yield* fileSystem.writeFileString(path.join(source, "settings.json"), '{"packages":[]}');
      yield* fileSystem.writeFileString(path.join(source, "auth.json"), "first sign-in");
      const agent = variable(
        yield* add("pi_work", instance("pi"), { pi: instance("pi") }),
        "PI_CODING_AGENT_DIR",
      );
      assert.deepStrictEqual((yield* fileSystem.readDirectory(agent)).toSorted(), [
        "auth.json",
        "extensions",
        "git",
        "npm",
        "prompts",
        "settings.json",
        "skills",
        "themes",
      ]);
      assert.strictEqual(yield* fileSystem.readFileString(path.join(agent, "auth.json")), "{}\n");
      assert.strictEqual(
        yield* fileSystem.readFileString(path.join(agent, "settings.json")),
        '{"packages":[]}',
      );
      // What `pi install` does in the first account afterwards.
      yield* fileSystem.makeDirectory(path.join(source, "npm", "node_modules", "guard"), {
        recursive: true,
      });
      assert.isTrue(yield* fileSystem.exists(path.join(agent, "npm", "node_modules", "guard")));
    }),
  );

  it.effect("shares from the Pi folder the first account's variables name", () =>
    Effect.gen(function* () {
      if (!symlinksSupported) return;
      const { fileSystem, path, home, add } = yield* makeHarness;
      const own = path.join(home, "my-pi");
      yield* fileSystem.makeDirectory(path.join(own, "skills", "mine"), { recursive: true });
      yield* fileSystem.makeDirectory(path.join(own, "commands"), { recursive: true });
      const added = yield* add("pi_work", instance("pi"), {
        pi: instance("pi", {
          environment: [{ name: "PI_CODING_AGENT_DIR", value: "~/my-pi", sensitive: false }],
        }),
      });
      const agent = variable(added, "PI_CODING_AGENT_DIR");
      assert.deepStrictEqual(yield* fileSystem.readDirectory(path.join(agent, "skills")), ["mine"]);
      // Nothing is made where Pi would still move the legacy `commands` folder.
      assert.isFalse(yield* fileSystem.exists(path.join(own, "prompts")));
      assert.isFalse(yield* fileSystem.exists(path.join(home, ".pi", "agent", "npm")));
    }),
  );

  it.effect("hard links a file where Windows refuses the symbolic link", () =>
    Effect.gen(function* () {
      if (!symlinksSupported) return;
      const { fileSystem, path, add } = yield* makeHarness;
      const refused = Effect.fail(
        PlatformError.systemError({
          _tag: "PermissionDenied",
          module: "FileSystem",
          method: "symlink",
        }),
      );
      const added = yield* add("claude_work", instance("claudeAgent")).pipe(
        Effect.provideService(FileSystem.FileSystem, { ...fileSystem, symlink: () => refused }),
        Effect.provideService(HostProcess.Platform, "win32"),
      );
      const folder = config(added).homePath!;
      assert.strictEqual(
        yield* fileSystem.readFileString(path.join(folder, "CLAUDE.md")),
        ".claude/CLAUDE.md",
      );
    }),
  );

  it.effect("leaves alone whatever already says which account it uses", () =>
    Effect.gen(function* () {
      const { fileSystem, path, stateDir, add } = yield* makeHarness;
      const env = (name: string) => ({
        environment: [{ name, value: "/fake", sensitive: false }],
      });
      const unchanged: Array<[string, ProviderInstanceConfig]> = [
        ["claudeAgent", instance("claudeAgent")],
        ["claude_a", instance("claudeAgent", { config: { homePath: "/fake" } })],
        ["claude_b", instance("claudeAgent", env("ANTHROPIC_API_KEY"))],
        ["claude_c", instance("claudeAgent", env("CLAUDE_CONFIG_DIR"))],
        ["codex_a", instance("codex", { config: { homePath: "/fake" } })],
        ["codex_b", instance("codex", { config: { shadowHomePath: "/fake" } })],
        ["codex_c", instance("codex", { config: { setupMode: "managed" } })],
        ["opencode_a", instance("opencode", { config: { serverUrl: "http://127.0.0.1:1" } })],
        ["opencode_b", instance("opencode", env("XDG_DATA_HOME"))],
        ["pi_a", instance("pi", env("PI_CODING_AGENT_DIR"))],
        ["kiro_a", instance("kiro")],
      ];
      for (const [id, next] of unchanged) assert.deepStrictEqual(yield* add(id, next), next);
      const next = instance("claudeAgent");
      assert.deepStrictEqual(yield* add("claude_d", next, {}, "upsert"), next);
      assert.deepStrictEqual(yield* add("claude_d", next, { claude_d: next }), next);
      assert.isFalse(yield* fileSystem.exists(path.join(stateDir, "provider-accounts")));
    }),
  );

  it.effect("gives the default name a folder once another account holds the first sign-in", () =>
    Effect.gen(function* () {
      const { add } = yield* makeHarness;
      for (const [driver, name] of [
        ["opencode", "XDG_DATA_HOME"],
        ["pi", "PI_CODING_AGENT_DIR"],
      ] as const) {
        // Added under its own name while the built-in one was off, so it uses the computer's.
        const work = instance(driver);
        assert.deepStrictEqual(yield* add(`${driver}_work`, work), work);
        const second = yield* add(driver, instance(driver), { [`${driver}_work`]: work });
        assert.include(variable(second, name), "provider-accounts");
        // Where the others have their own, the default name is still the first account.
        const own = yield* add(driver, instance(driver), { [`${driver}_work`]: second });
        assert.deepStrictEqual(own, instance(driver));
      }
    }),
  );

  it.effect("makes no folder where a managed policy owns what would name it", () =>
    Effect.gen(function* () {
      const { fileSystem, path, stateDir, add } = yield* makeHarness;
      const first = { opencode: instance("opencode"), pi: instance("pi") };
      const refused: Array<[string, string, string]> = [
        ["claude_work", "claudeAgent", "config.homePath"],
        ["codex_work", "codex", "config.shadowHomePath"],
        ["opencode_work", "opencode", "environment"],
        ["pi_work", "pi", "environment.PI_CODING_AGENT_DIR"],
      ];
      for (const [id, driver, locked] of refused) {
        const next = instance(driver);
        const added = yield* add(id, next, first, "create", { [driver]: [locked] });
        assert.deepStrictEqual(added, next);
      }
      assert.isFalse(yield* fileSystem.exists(path.join(stateDir, "provider-accounts")));
      // A lock on something else leaves the folder.
      const added = yield* add("claude_work", instance("claudeAgent"), {}, "create", {
        claudeAgent: ["config.binaryPath"],
      });
      assert.include(config(added).homePath, "provider-accounts");
    }),
  );

  it.effect("shares from the folder the first account's settings name", () =>
    Effect.gen(function* () {
      const { fileSystem, path, home, add } = yield* makeHarness;
      const claudeHome = path.join(home, "elsewhere");
      yield* fileSystem.makeDirectory(path.join(claudeHome, "agents"), { recursive: true });
      const claude = yield* add("claude_work", instance("claudeAgent"), {
        claudeAgent: instance("claudeAgent", { config: { homePath: claudeHome } }),
      });
      if (symlinksSupported) {
        assert.deepStrictEqual(yield* fileSystem.readDirectory(config(claude).homePath!), [
          "agents",
        ]);
      }
      const codex = yield* add("codex_work", instance("codex"), {
        codex: instance("codex", { config: { homePath: "~/codex-first" } }),
      });
      assert.strictEqual(config(codex).homePath, "~/codex-first");
    }),
  );

  it.effect("keeps an inherited Claude key out of an added account's sign-in terminal", () =>
    Effect.gen(function* () {
      const { add } = yield* makeHarness;
      const added = yield* add("claude_work", instance("claudeAgent"));
      assert.include(inheritedTerminalCredentialNames(added), "ANTHROPIC_API_KEY");
      assert.deepStrictEqual(inheritedTerminalCredentialNames(instance("claudeAgent")), []);
    }),
  );
});
