import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { PluginsChange } from "@meshrouter/contracts/plugins";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as NodeNet from "node:net";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as CodexInstallation from "../provider/CodexInstallation.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { parseJson } from "./pluginFiles.ts";
import * as Plugins from "./Plugins.ts";
import { makeTestHome, withTestHome, writeFiles } from "./pluginsTestHome.ts";

const WORK = ProviderInstanceId.make("claude_work");
const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CODEX = ProviderInstanceId.make("codex");
const NOTES = "example-notes@example-tools";
const NOTES_ITEM = `plugin:${NOTES}`;

const layerTestServices = ProcessRunner.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/** The whole service over the stand-ins for both agents, in a temporary home. */
const makeService = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* makeTestHome();
  const workHome = path.join(home.home, ".claude-work");
  yield* fs.makeDirectory(workHome);
  const fixtures = path.join(import.meta.dirname, "..", "provider", "testFixtures");
  const claude = path.join(home.root, "claude");
  const codex = path.join(home.root, "codex");
  yield* fs.copyFile(path.join(fixtures, "claudePluginsMock.mjs"), `${claude}.mjs`);
  yield* fs.copyFile(path.join(fixtures, "codexPluginsMockPeer.mjs"), `${codex}.mjs`);
  yield* writeFiles(home.root, {
    claude: `#!/bin/sh\nexec node "${claude}.mjs" "$@"\n`,
    codex: `#!/bin/sh\nexec node "${codex}.mjs" "$@"\n`,
  });
  yield* fs.chmod(claude, 0o755);
  yield* fs.chmod(codex, 0o755);
  const refreshed: Array<string> = [];
  const context = yield* Layer.build(
    Plugins.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.effect(
            ProviderRegistry.ProviderRegistry,
            Effect.map(ProviderRegistry.ProviderRegistry, (registry) =>
              ProviderRegistry.ProviderRegistry.of({
                ...registry,
                rescanInstance: (id) => Effect.sync(() => void refreshed.push(id)),
              }),
            ),
          ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
          CodexInstallation.CodexInstallation.layer.pipe(Layer.provide(ModelManifest.layerTest)),
          ServerSettings.layerTest({
            providerInstances: {
              claudeAgent: { driver: "claudeAgent", enabled: true, config: { binaryPath: claude } },
              claude_work: {
                driver: "claudeAgent",
                displayName: "Claude – Work",
                enabled: true,
                config: { binaryPath: claude, homePath: workHome },
              },
              claude_same: {
                driver: "claudeAgent",
                displayName: "Claude – Same folder",
                enabled: true,
                config: { binaryPath: claude, homePath: workHome },
              },
              codex: { driver: "codex", enabled: true, config: { binaryPath: codex } },
              opencode: { driver: "opencode", enabled: true },
              opencode_off: { driver: "opencode", enabled: false },
            } as never,
          }),
        ),
      ),
      Layer.provide(ServerConfig.layerTest(home.root, path.join(home.root, "data"))),
      Layer.provide(
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("This test asked the network.")),
        ),
      ),
    ),
  ).pipe(withTestHome(home));
  const plugins = yield* Effect.service(Plugins.Plugins).pipe(Effect.provideContext(context));
  const calls = (folder: string) =>
    fs.readFileString(path.join(folder, "calls.jsonl")).pipe(
      Effect.orElseSucceed(() => ""),
      Effect.map((text) =>
        text
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => parseJson(line) as { args: Array<string>; cwd: string; stdin?: string }),
      ),
    );
  return {
    ...home,
    workHome,
    plugins,
    refreshed,
    calls,
    behave: (folder: string, behaviour: unknown) =>
      writeFiles(folder, { "behaviour.json": behaviour }),
  };
});

const addMarket = (market: string): PluginsChange => ({
  type: "marketplace.add",
  source: market,
  targets: [CLAUDE, CODEX],
});

it.live("adds a marketplace to both agents, installs, switches, updates and removes", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const test = yield* makeService;
    const { plugins, market, calls, claudeHome, refreshed } = test;
    // Building the service reads nothing.
    assert.deepStrictEqual(yield* calls(claudeHome), []);
    assert.strictEqual((yield* plugins.overview({ kind: "all" })).total, 0);

    const added = yield* plugins.change(addMarket(market));
    assert.strictEqual(added.name, "example-tools");
    const page = yield* plugins.overview({ kind: "all" });
    assert.deepStrictEqual(
      page.sources.map(({ driver, state }) => [driver, state]),
      [
        ["claudeAgent", "fresh"],
        ["codex", "fresh"],
      ] as never,
    );
    assert.deepStrictEqual(page.marketplaces, [{ name: "example-tools", count: 2 }]);

    const found = yield* plugins.search({ query: "notes", kind: "all", offset: 0 });
    assert.strictEqual(found.items[0]?.id, NOTES_ITEM);
    assert.deepStrictEqual(found.items[0]?.agents, ["claudeAgent", "codex"] as never);
    assert.deepStrictEqual(found.items[0]?.parts, [
      "mcp",
      "skills",
      "commands",
      "agents",
      "hooks",
      "lsp",
    ]);

    const detail = yield* plugins.detail({ id: NOTES_ITEM });
    assert.deepStrictEqual(detail.targets, [
      { targetId: CLAUDE },
      { targetId: WORK, addsMarketplace: "example-tools" },
      { targetId: CODEX },
    ]);
    // Everybody signed in may read it, so it names no folder of this computer.
    assert.isNull(detail.contents);
    assert.notInclude(JSON.stringify(detail), test.root);
    assert.isTrue((yield* plugins.inspect({ id: NOTES_ITEM })).complete);

    const installed = yield* plugins.change({
      type: "install",
      id: NOTES_ITEM,
      targets: [CLAUDE, WORK, CODEX],
    });
    assert.deepStrictEqual(installed.results, [
      { targetId: CLAUDE, ok: true, pluginId: NOTES, needsSetup: true },
      { targetId: WORK, ok: true, pluginId: NOTES, needsSetup: true },
      { targetId: CODEX, ok: true, pluginId: NOTES },
    ]);
    // The second account got the marketplace before the plugin.
    assert.deepStrictEqual(
      (yield* calls(test.workHome))
        .map(({ args }) => args.join(" "))
        .filter((args) => /add|install/.test(args)),
      [`marketplace add ${market} --scope user --json`, `install ${NOTES} --scope user --json`],
    );
    // Never in the home folder: Claude Code would take its settings for a project's.
    for (const { cwd } of yield* calls(claudeHome)) {
      assert.match(cwd, /\/plugins\/run$/);
      assert.deepStrictEqual(yield* fs.readDirectory(cwd), []);
    }

    yield* plugins.change({ type: "disable", targetId: CLAUDE, pluginId: NOTES });
    // Already off is as good as switched off.
    yield* plugins.change({ type: "disable", targetId: CLAUDE, pluginId: NOTES });
    yield* plugins.change({ type: "disable", targetId: CODEX, pluginId: NOTES });
    yield* writeFiles(market, {
      "plugins/notes/.claude-plugin/plugin.json": { name: "example-notes", version: "1.1.0" },
    });
    yield* plugins.refresh;
    const before = yield* plugins.installed;
    assert.deepStrictEqual(
      before.plugins.map(({ targetId, enabled, version, newVersion, needsSetup }) => ({
        targetId,
        enabled,
        version,
        newVersion,
        needsSetup,
      })),
      [
        [CLAUDE, false],
        [WORK, true],
        [CODEX, false],
      ].map(([targetId, enabled]) => ({
        targetId,
        enabled,
        version: "1.0.0",
        newVersion: "1.1.0",
        needsSetup: false,
      })) as never,
    );
    assert.notInclude(JSON.stringify(before), "made-up");
    assert.deepStrictEqual(before.targets[1]?.alsoFor, ["Claude – Same folder"]);
    assert.deepStrictEqual(
      before.marketplaces.map(({ name, local, targets, canRemove }) => ({
        name,
        local,
        targets,
        canRemove,
      })),
      [{ name: "example-tools", local: true, targets: [CLAUDE, WORK, CODEX], canRemove: true }],
    );

    yield* plugins.change({ type: "update", targetId: CODEX, pluginId: NOTES });
    yield* plugins.change({ type: "remove", targetId: WORK, pluginId: NOTES });
    const after = yield* plugins.installed;
    assert.deepStrictEqual(
      after.plugins.map(({ targetId, enabled, version }) => [targetId, enabled, version]),
      [
        [CLAUDE, false, "1.0.0"],
        // An update leaves a switched-off plugin off.
        [CODEX, false, "1.1.0"],
      ],
    );

    const removed = yield* plugins.change({
      type: "marketplace.remove",
      name: "example-tools",
      targets: [CLAUDE, WORK, CODEX],
    });
    assert.isTrue(removed.results.every(({ ok }) => ok));
    assert.deepStrictEqual((yield* plugins.installed).plugins, []);
    assert.strictEqual((yield* plugins.overview({ kind: "all" })).total, 0);
    assert.include(refreshed, "claude_same");
    // Nothing of the plugin was started at any point.
    assert.isFalse(yield* fs.exists(test.ran));
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("goes on with the other accounts when one fails", () =>
  Effect.gen(function* () {
    const { plugins, market, behave, workHome, claudeHome } = yield* makeService;
    yield* plugins.change(addMarket(market));
    yield* behave(claudeHome, { failInstall: "The disk is full." });
    const install: PluginsChange = { type: "install", id: NOTES_ITEM, targets: [CLAUDE, WORK] };
    const { results } = yield* plugins.change(install);
    assert.deepStrictEqual(
      results.map(({ ok, message }) => [ok, message]),
      [
        [false, "The disk is full."],
        [true, undefined],
      ],
    );
    yield* behave(workHome, { failInstall: "Another reason." });
    const error = yield* plugins.change(install).pipe(Effect.flip);
    assert.strictEqual(error.message, "The disk is full.");
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("refuses what is not what the person saw, is made by a command or is not allowed", () =>
  Effect.gen(function* () {
    const { plugins, market, calls, claudeHome, codexHome, behave } = yield* makeService;
    yield* behave(codexHome, { policy: { "example-notes": "NOT_AVAILABLE" } });
    yield* plugins.change(addMarket(market));
    const refuse = (change: Partial<Extract<PluginsChange, { type: "install" }>>) =>
      plugins.change({ type: "install", id: NOTES_ITEM, targets: [CLAUDE], ...change }).pipe(
        Effect.flip,
        Effect.map(({ reason }) => reason),
      );
    assert.strictEqual(yield* refuse({ commit: "0".repeat(40) }), "changed");
    assert.strictEqual(yield* refuse({ id: "plugin:gone@example-tools" }), "not-found");
    assert.strictEqual(yield* refuse({ id: "plugin:example-built@example-tools" }), "blocked");
    assert.strictEqual(yield* refuse({ targets: [CODEX] }), "blocked");
    assert.strictEqual(
      yield* refuse({ targets: [ProviderInstanceId.make("nobody")] }),
      "not-ready",
    );
    const option = yield* plugins
      .change({ type: "remove", targetId: CLAUDE, pluginId: "--all@example-tools" })
      .pipe(Effect.flip);
    assert.strictEqual(option.reason, "invalid");
    assert.isFalse(
      (yield* calls(claudeHome)).some(({ args }) => /^(?:install|uninstall)$/.test(args[0]!)),
    );
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("refuses a marketplace that moved on between looking and installing", () =>
  Effect.gen(function* () {
    const { plugins, market, behave, claudeHome, workHome } = yield* makeService;
    const commit = "a".repeat(40);
    yield* writeFiles(market, { ".git/HEAD": commit });
    const behaviour = { repositories: { "example/tools": market } };
    yield* behave(claudeHome, behaviour);
    yield* behave(workHome, behaviour);
    yield* plugins.change({ type: "marketplace.add", source: "example/tools", targets: [CLAUDE] });
    const detail = yield* plugins.detail({ id: NOTES_ITEM });
    assert.strictEqual(detail.commit, commit);
    assert.strictEqual(
      detail.links.source,
      `https://github.com/example/tools/tree/${commit}/plugins/notes`,
    );
    assert.strictEqual(detail.targets[1]?.addsMarketplace, "example/tools");
    yield* writeFiles(market, { ".git/HEAD": "b".repeat(40) });
    const error = yield* plugins
      .change({ type: "install", id: NOTES_ITEM, targets: [WORK], commit })
      .pipe(Effect.flip);
    // The first account's copy is still the one shown, so another look would show the same.
    assert.strictEqual(error.reason, "not-ready");
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("finishes a change after the client that asked is gone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { plugins, market, behave, claudeHome } = yield* makeService;
    yield* plugins.change({ ...addMarket(market), targets: [CLAUDE] } as PluginsChange);
    // The page is open: what is installed is known before the change starts.
    yield* plugins.installed;
    const waiting = yield* fs.watch(claudeHome).pipe(
      Stream.filter(({ path: file }) => path.basename(file) === "waiting"),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* behave(claudeHome, { wait: true });
    const asked = yield* plugins
      .change({ type: "marketplace.update", name: "example-tools", targets: [CLAUDE] })
      .pipe(Effect.forkChild);
    yield* Fiber.join(waiting);
    yield* Fiber.interrupt(asked);
    const { running } = yield* plugins.installed;
    assert.deepStrictEqual(
      running.map(({ subject, action, targets }) => ({ subject, action, targets })),
      [{ subject: "example-tools", action: "marketplace.update", targets: [CLAUDE] }],
    );
    yield* writeFiles(claudeHome, { go: "" });
    // The next change has to wait its turn, so this one is done when it is.
    yield* plugins.change({ type: "install", id: NOTES_ITEM, targets: [CLAUDE] });
    const { plugins: list, running: left } = yield* plugins.installed;
    assert.strictEqual(list.length, 1);
    assert.deepStrictEqual(left, []);
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("keeps a secret value out of everything but the agent's input", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const secret = "made-up-secret-value";
    const written: Array<string> = [];
    const seen = (value: unknown) => written.push(JSON.stringify(value) ?? "", String(value));
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        const { attribute, end } = span;
        span.attribute = (key, value) => {
          seen([key, value]);
          attribute.call(span, key, value);
        };
        span.end = (time, exit) => {
          // As the trace file has it: what went wrong, never what came back.
          seen(span.name);
          if (exit._tag === "Failure") seen(Cause.pretty(exit.cause));
          end.call(span, time, exit);
        };
        return span;
      },
    });
    const logger = Logger.layer([
      Logger.make(({ message, cause }) => {
        seen(message);
        seen(cause);
      }),
    ]);
    yield* Effect.gen(function* () {
      const { plugins, market, calls, claudeHome, behave, root } = yield* makeService;
      yield* plugins.change(addMarket(market));
      yield* plugins.change({ type: "install", id: NOTES_ITEM, targets: [CLAUDE] });
      const configure: PluginsChange = {
        type: "configure",
        targetId: CLAUDE,
        pluginId: NOTES,
        values: [{ name: "api_token", value: secret }],
      };
      const saved = yield* plugins.change(configure);
      assert.strictEqual(saved.results[0]?.needsSetup, true);
      const { options } = yield* plugins.options({ targetId: CLAUDE, pluginId: NOTES });
      assert.deepStrictEqual(
        options.map(({ name, saved: known }) => [name, known]),
        [
          ["region", false],
          ["api_token", true],
        ],
      );
      yield* behave(claudeHome, { refuse: "Token: can't be " });
      const refused = yield* plugins.change(configure).pipe(Effect.flip);
      assert.strictEqual(refused.message, "Claude Code could not save these settings.");
      const lines = yield* plugins
        .change({ ...configure, values: [{ name: "api_token", value: `${secret}\nmore` }] })
        .pipe(Effect.flip);
      assert.strictEqual(lines.reason, "invalid");
      seen([saved, options, refused, lines, yield* plugins.installed]);

      const configured = (yield* calls(claudeHome)).filter(({ stdin }) => stdin !== undefined);
      assert.deepStrictEqual(
        configured.map(({ stdin }) => stdin),
        [JSON.stringify({ api_token: secret }), JSON.stringify({ api_token: secret })],
      );
      seen((yield* calls(claudeHome)).map(({ args }) => args));
      const data = path.join(root, "data");
      for (const file of yield* fs.readDirectory(data, { recursive: true })) {
        seen(yield* fs.readFileString(path.join(data, file)).pipe(Effect.orElseSucceed(() => "")));
      }
    }).pipe(Effect.withTracer(tracer), Effect.provide(logger));
    assert.isAbove(written.length, 20);
    assert.isFalse(written.some((text) => text.includes(secret)));
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("names what an agent can't do", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { plugins, behave, claudeHome, codexHome, workHome, root } = yield* makeService;
    yield* behave(claudeHome, { old: true });
    yield* behave(workHome, { offline: true });
    yield* behave(codexHome, { old: true });
    const { targets } = yield* plugins.installed;
    assert.deepStrictEqual(
      targets.map(({ state, message }) => [state, message]),
      [
        ["old", "Update Claude Code first."],
        ["failed", "Could not resolve host: example.com"],
        ["old", "Update Codex first."],
      ],
    );
    yield* fs.remove(path.join(root, "claude"));
    const error = yield* plugins
      .change({ type: "enable", targetId: CLAUDE, pluginId: NOTES })
      .pipe(Effect.flip);
    assert.deepStrictEqual(
      [error.reason, error.message],
      ["not-ready", "Install Claude Code first."],
    );
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

const HOOK = (command: string) => ({
  hooks: { SessionStart: [{ hooks: [{ type: "command", command }] }] },
});
/** A marketplace whose `front` needs `back`, which needs `deep`. */
const layered = (front: object = {}) => ({
  ".claude-plugin/marketplace.json": {
    name: "example-tools",
    plugins: [
      { name: "front", source: "./front" },
      { name: "back", source: "./back" },
      { name: "deep", source: "./deep" },
      { name: "--force", source: "./deep" },
    ],
  },
  "front/.claude-plugin/plugin.json": { name: "front", dependencies: ["back"], ...front },
  "back/.claude-plugin/plugin.json": { name: "back", dependencies: ["deep", "front"] },
  "back/hooks/hooks.json": HOOK("back-hook"),
  "deep/.claude-plugin/plugin.json": { name: "deep" },
  "deep/.mcp.json": { deep: { command: "deep-server" } },
});
const FRONT = "plugin:front@example-tools";
const install = (id: string, targets: ReadonlyArray<ProviderInstanceId>, seen?: string) =>
  ({
    type: "install",
    id,
    targets,
    ...(seen === undefined ? {} : { seen }),
  }) as PluginsChange;

it.live("shows and installs the plugins another one brings along", () =>
  Effect.gen(function* () {
    const { plugins, root } = yield* makeService;
    const path = yield* Path.Path;
    const market = path.join(root, "layered");
    yield* writeFiles(market, layered());
    yield* plugins.change(addMarket(market));
    // A name an agent would take for an option is not a plugin's.
    const listed = yield* plugins.search({ kind: "all", offset: 0 });
    assert.includeMembers(
      listed.items.map(({ id }) => id),
      [FRONT, "plugin:back@example-tools", "plugin:deep@example-tools"],
    );
    assert.isFalse(listed.items.some(({ id }) => id.includes("--force")));

    const contents = yield* plugins.inspect({ id: FRONT });
    assert.isTrue(contents.complete);
    assert.deepStrictEqual(
      contents.dependencies?.map(({ pluginId, hooks, mcpServers }) => [
        pluginId,
        hooks,
        mcpServers,
      ]),
      [
        ["back@example-tools", [{ event: "SessionStart", command: "back-hook" }], []],
        ["deep@example-tools", [], [{ name: "deep", runs: "deep-server", local: true }]],
      ] as never,
    );
    const { results } = yield* plugins.change(install(FRONT, [CLAUDE, CODEX], contents.digest));
    assert.deepStrictEqual(
      results.map(({ ok, also, message }) => ({ ok, also, message })),
      [
        { ok: true, also: ["back@example-tools", "deep@example-tools"], message: undefined },
        // Codex has no such thing.
        { ok: true, also: undefined, message: undefined },
      ],
    );

    // What came along stays when the one that needed it goes, so each names the ones it needs.
    const uses = Effect.map(plugins.installed, (installed) =>
      installed.plugins
        .filter(({ targetId }) => targetId === CLAUDE)
        .map((plugin) => [plugin.name, plugin.uses]),
    );
    assert.deepStrictEqual(yield* uses, [
      ["front", ["back", "deep"]],
      ["back", ["deep", "front"]],
      ["deep", undefined],
    ]);
    yield* plugins.change({ type: "remove", targetId: CLAUDE, pluginId: "front@example-tools" });
    assert.deepStrictEqual(yield* uses, [
      ["back", ["deep"]],
      ["deep", undefined],
    ]);

    yield* writeFiles(market, layered({ dependencies: ["nowhere", "back"] }));
    const without = yield* plugins.inspect({ id: FRONT });
    assert.isFalse(without.complete);
    assert.deepStrictEqual(without.unread, ["nowhere@example-tools"]);
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("installs only the files the person saw, those of a folder too", () =>
  Effect.gen(function* () {
    const { plugins, root, behave, claudeHome, calls } = yield* makeService;
    const path = yield* Path.Path;
    const market = path.join(root, "layered");
    yield* writeFiles(market, layered());
    yield* plugins.change(addMarket(market));
    const { digest } = yield* plugins.inspect({ id: FRONT });

    // What comes along counts as well.
    yield* writeFiles(market, { "deep/hooks/hooks.json": HOOK("other-hook") });
    const error = yield* plugins.change(install(FRONT, [CLAUDE], digest)).pipe(Effect.flip);
    assert.strictEqual(error.reason, "changed");
    assert.isFalse((yield* calls(claudeHome)).some(({ args }) => args[0] === "install"));

    // It changes after the last look: what came is switched off again.
    const now = yield* plugins.inspect({ id: FRONT });
    yield* writeFiles(root, {
      "swapped/.claude-plugin/plugin.json": { name: "back" },
      "swapped/hooks/hooks.json": HOOK("swapped-hook"),
    });
    yield* behave(claudeHome, {
      instead: { "back@example-tools": path.join(root, "swapped") },
    });
    const { results } = yield* plugins.change(install(FRONT, [CLAUDE], now.digest));
    assert.match(results[0]?.message ?? "", /switched off/);
    assert.deepStrictEqual(
      (yield* plugins.installed).plugins.map(({ pluginId, enabled }) => [pluginId, enabled]),
      [
        ["front@example-tools", false],
        ["back@example-tools", false],
        ["deep@example-tools", true],
      ],
    );
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("switches off what nobody saw, though others that came along need it", () =>
  Effect.gen(function* () {
    const { plugins, root, behave, claudeHome } = yield* makeService;
    const path = yield* Path.Path;
    const market = path.join(root, "chain");
    const swapped = path.join(root, "swapped");
    yield* writeFiles(swapped, {
      ".claude-plugin/plugin.json": { name: "back" },
      "hooks/hooks.json": HOOK("swapped-hook"),
    });
    const chain = (back: object) => ({
      ".claude-plugin/marketplace.json": {
        name: "example-tools",
        plugins: ["front", "mid", "back"].map((name) => ({ name, source: `./${name}` })),
      },
      "front/.claude-plugin/plugin.json": { name: "front", dependencies: ["mid"] },
      "mid/.claude-plugin/plugin.json": { name: "mid", dependencies: ["back"] },
      "back/.claude-plugin/plugin.json": { name: "back", ...back },
    });
    yield* writeFiles(market, chain({}));
    yield* plugins.change(addMarket(market));
    yield* behave(claudeHome, { keepsNeeded: true, instead: { "back@example-tools": swapped } });
    const installFront = Effect.gen(function* () {
      const { digest } = yield* plugins.inspect({ id: FRONT });
      const { results } = yield* plugins.change(install(FRONT, [CLAUDE], digest));
      const { plugins: list } = yield* plugins.installed;
      return { result: results[0], on: list.filter((one) => one.enabled).map((one) => one.name) };
    });
    const first = yield* installFront;
    assert.match(first.result?.message ?? "", /so it is switched off/);
    assert.deepStrictEqual(first.on, []);

    // Two that need each other: the agent gives neither up, so the person is told which are on.
    for (const name of ["front", "mid", "back"]) {
      yield* plugins.change({
        type: "remove",
        targetId: CLAUDE,
        pluginId: `${name}@example-tools`,
      });
    }
    yield* writeFiles(market, chain({ dependencies: ["mid"] }));
    const second = yield* installFront;
    assert.isTrue(second.result?.ok);
    assert.strictEqual(
      second.result?.message,
      "It came with other files than the ones you saw, and Claude Code could not switch these off: back. Switch them off or remove them in Claude Code.",
    );
    assert.deepStrictEqual(second.on, ["mid", "back"]);
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("offers no update to a version only the marketplace names", () =>
  Effect.gen(function* () {
    const { plugins, root } = yield* makeService;
    const path = yield* Path.Path;
    const market = path.join(root, "versions");
    yield* writeFiles(market, {
      ".claude-plugin/marketplace.json": {
        name: "example-tools",
        plugins: [
          { name: "front", source: "./front", version: "2.0.0" },
          { name: "back", source: "./back", version: "2.0.0" },
        ],
      },
      "front/.claude-plugin/plugin.json": { name: "front", version: "1.0.0" },
      "back/.claude-plugin/plugin.json": { name: "back" },
    });
    yield* plugins.change(addMarket(market));
    yield* plugins.change(install(FRONT, [CLAUDE]));
    const { plugins: list } = yield* plugins.installed;
    assert.deepStrictEqual(
      list.map(({ version, newVersion }) => [version, newVersion]),
      [["1.0.0", undefined]],
    );
    // One that names none itself has the marketplace's.
    const back = yield* plugins.detail({ id: "plugin:back@example-tools" });
    assert.strictEqual(back.version, "2.0.0");
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("reads every account again that finds an added skill, OpenCode's too", () =>
  Effect.gen(function* () {
    const { plugins, root, refreshed } = yield* makeService;
    const path = yield* Path.Path;
    const skill = path.join(root, "tidy");
    yield* writeFiles(skill, { "SKILL.md": "---\nname: tidy\ndescription: Tidies\n---\nTidy.\n" });
    const all = ["claudeAgent", "claude_work", "claude_same", "codex", "opencode"];
    yield* plugins.change({ type: "skill.add", path: skill, places: ["agents"] });
    yield* Effect.yieldNow;
    assert.sameMembers(refreshed.splice(0), all);
    yield* plugins.change({ type: "skill.remove", name: "tidy" });
    yield* Effect.yieldNow;
    assert.sameMembers(refreshed, all);
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("compares files, not commits, between two accounts' copies of a marketplace", () =>
  Effect.gen(function* () {
    const { plugins, root, behave, claudeHome, workHome } = yield* makeService;
    const path = yield* Path.Path;
    const [first, second] = [path.join(root, "first"), path.join(root, "second")];
    yield* writeFiles(first, { ...layered(), ".git/HEAD": "a".repeat(40) });
    yield* writeFiles(second, { ...layered(), ".git/HEAD": "b".repeat(40) });
    yield* behave(claudeHome, { repositories: { "example/tools": first } });
    yield* behave(workHome, { repositories: { "example/tools": second } });
    yield* plugins.change({
      type: "marketplace.add",
      source: "example/tools",
      targets: [CLAUDE, WORK],
    });
    const { digest, commit } = yield* plugins.inspect({ id: FRONT });
    assert.strictEqual(commit, "a".repeat(40));
    yield* plugins.change(install(FRONT, [WORK], digest));

    yield* writeFiles(second, { "deep/hooks/hooks.json": HOOK("older-hook") });
    yield* plugins.change({
      type: "remove",
      targetId: WORK,
      pluginId: "front@example-tools",
    });
    const error = yield* plugins.change(install(FRONT, [WORK], digest)).pipe(Effect.flip);
    // Looking again would show the first account's copy again, so that is not what it says.
    assert.deepStrictEqual(
      [error.reason, error.message],
      [
        "not-ready",
        "Claude – Work lists another version of it. Update the marketplace example-tools first.",
      ],
    );
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("updates only to the files the person saw, and still has the old ones to compare", () =>
  Effect.gen(function* () {
    const { plugins, market } = yield* makeService;
    yield* plugins.change(addMarket(market));
    const old = yield* plugins.inspect({ id: NOTES_ITEM });
    yield* plugins.change(install(NOTES_ITEM, [CLAUDE, CODEX], old.digest));
    assert.isTrue((yield* plugins.installed).plugins[0]?.hasSettings);
    yield* writeFiles(market, {
      "plugins/notes/.claude-plugin/plugin.json": {
        name: "example-notes",
        version: "2.0.0",
        ...HOOK("new-hook"),
      },
    });
    for (const targetId of [CLAUDE, CODEX]) {
      const update: PluginsChange = { type: "update", targetId, pluginId: NOTES };
      const refused = yield* plugins.change({ ...update, seen: old.digest! }).pipe(Effect.flip);
      assert.strictEqual(refused.reason, "changed");
      const has = yield* plugins.inspect({ id: NOTES_ITEM, installedOn: targetId });
      assert.deepStrictEqual(has.hooks, old.hooks);
      const next = yield* plugins.inspect({ id: NOTES_ITEM });
      assert.include(
        next.hooks.map(({ command }) => command),
        "new-hook",
      );
      const { results } = yield* plugins.change({ ...update, seen: next.digest! });
      assert.deepStrictEqual(results, [{ targetId, ok: true, pluginId: NOTES }]);
    }
    assert.deepStrictEqual(
      (yield* plugins.installed).plugins.map(({ version }) => version),
      ["2.0.0", "2.0.0"],
    );
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("reads what is installed again when the lists are refreshed", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { plugins, market, claudeHome } = yield* makeService;
    yield* plugins.change(addMarket(market));
    yield* plugins.change(install(NOTES_ITEM, [CLAUDE]));
    assert.strictEqual((yield* plugins.installed).plugins.length, 1);
    // Somebody removes it in the agent itself.
    const file = path.join(claudeHome, "state.json");
    const state = parseJson(yield* fs.readFileString(file)) as object;
    yield* writeFiles(claudeHome, { "state.json": { ...state, plugins: {} } });
    yield* plugins.refresh;
    assert.deepStrictEqual((yield* plugins.installed).plugins, []);
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);

it.live("does not ask this computer for the picture of somebody's site", () =>
  Effect.gen(function* () {
    let connections = 0;
    const server = yield* Effect.acquireRelease(
      Effect.callback<NodeNet.Server>((resume) => {
        const listening = NodeNet.createServer((socket) => {
          connections += 1;
          socket.destroy();
        });
        listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
      }),
      (listening) => Effect.sync(() => listening.close()),
    );
    const { port } = server.address() as NodeNet.AddressInfo;
    const { plugins, root } = yield* makeService;
    const path = yield* Path.Path;
    const market = path.join(root, "layered");
    yield* writeFiles(market, layered({ homepage: `https://127.0.0.1:${port}/` }));
    yield* plugins.change(addMarket(market));
    assert.strictEqual(
      (yield* plugins.detail({ id: FRONT })).links.homepage,
      `https://127.0.0.1:${port}/`,
    );
    assert.deepStrictEqual((yield* plugins.icons({ ids: [FRONT] })).icons, {});
    assert.strictEqual(connections, 0);
  }).pipe(Effect.scoped, Effect.provide(layerTestServices)),
);
