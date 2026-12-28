import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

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
  ) =>
    withProviderAccountFolder({
      settings: { providerInstances },
      mutation: { operation, instanceId: ProviderInstanceId.make(instanceId), instance: next },
      stateDir,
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
        assert.deepStrictEqual(yield* fileSystem.readDirectory(agent), ["prompts"]);
      }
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

  it.effect("keeps an inherited Claude key out of an added account's sign-in terminal", () =>
    Effect.gen(function* () {
      const { add } = yield* makeHarness;
      const added = yield* add("claude_work", instance("claudeAgent"));
      assert.include(inheritedTerminalCredentialNames(added), "ANTHROPIC_API_KEY");
      assert.deepStrictEqual(inheritedTerminalCredentialNames(instance("claudeAgent")), []);
    }),
  );
});
