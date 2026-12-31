import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import type { AgentLibrary, PluginAgent } from "./library.ts";
import { makeLibraryStore } from "./libraryStore.ts";
import {
  agentFailed,
  agentMissing,
  type PluginAccount,
  type PluginAgentError,
} from "./pluginAccounts.ts";

const account = (agent: PluginAgent): PluginAccount => ({
  id: ProviderInstanceId.make(agent),
  agent,
  name: agent,
  others: [],
  home: `/home/example/.${agent}`,
  command: agent,
  launchArgs: "",
  environment: {},
});

/** A store whose agents answer what the test says, with a count of how often each was asked. */
const makeStore = Effect.fnUntraced(function* (
  agents: ReadonlyArray<PluginAgent> = ["claudeAgent"],
) {
  const answers: { [agent in PluginAgent]?: string | PluginAgentError } = {};
  const reads: Array<PluginAgent> = [];
  let gate: Deferred.Deferred<void> | undefined;
  const store = yield* makeLibraryStore({
    scope: yield* Effect.scope,
    accounts: Effect.succeed(agents.map(account)),
    read: Effect.fnUntraced(function* (agent, own) {
      reads.push(agent);
      // An agent always takes a moment, in which others can ask too.
      yield* Effect.yieldNow;
      if (gate !== undefined) yield* Deferred.await(gate);
      const answer = answers[agent] ?? "first";
      if (typeof answer !== "string") return yield* answer;
      const library: AgentLibrary = {
        readAt: yield* Clock.currentTimeMillis,
        homes: own.map(({ home }) => home),
        entries: [
          {
            pluginId: `${answer}@${agent}`,
            name: answer,
            marketplace: agent,
            folder: "",
            location: { type: "agent" },
          },
        ],
        marketplaces: [],
        featured: [],
      };
      return library;
    }),
  });
  const names = store.current.pipe(
    Effect.map(({ library }) => library.rows.map(({ item }) => item.name)),
  );
  return {
    store,
    names,
    reads,
    answers,
    hold: (value: Deferred.Deferred<void> | undefined) => {
      gate = value;
    },
  };
});

const layerStore = ServerConfig.layerTest(process.cwd(), { prefix: "meshrouter-library-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const cacheFile = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join((yield* ServerConfig.ServerConfig).stateDir, "plugins", "library.json");
});

it.effect("asks no agent before somebody opens the page, then once for ten requests", () =>
  Effect.gen(function* () {
    const { store, reads, names } = yield* makeStore();
    assert.deepStrictEqual(reads, []);
    const all = yield* Effect.all(
      Array.from({ length: 10 }, () => names),
      {
        concurrency: "unbounded",
      },
    );
    assert.deepStrictEqual(
      all,
      Array.from({ length: 10 }, () => ["first"]),
    );
    assert.deepStrictEqual(reads, ["claudeAgent"]);
    yield* TestClock.adjust("1 second");
    yield* Effect.all([store.refresh, store.refresh, store.refresh], { concurrency: "unbounded" });
    assert.strictEqual(reads.length, 2);
  }).pipe(Effect.scoped, Effect.provide(layerStore)),
);

it.effect("serves an old list at once and renews it behind", () =>
  Effect.gen(function* () {
    const { store, names, reads, answers, hold } = yield* makeStore();
    yield* names;
    yield* TestClock.adjust("59 minutes");
    yield* names;
    assert.strictEqual(reads.length, 1);
    yield* TestClock.adjust("2 minutes");
    answers.claudeAgent = "second";
    const gate = yield* Deferred.make<void>();
    hold(gate);
    // The agent has not answered yet.
    assert.deepStrictEqual(yield* names, ["first"]);
    yield* Deferred.succeed(gate, undefined);
    // Waits for the reading above instead of starting another.
    yield* store.upToDate;
    assert.deepStrictEqual(yield* names, ["second"]);
    assert.strictEqual(reads.length, 2);
  }).pipe(Effect.scoped, Effect.provide(layerStore)),
);

it.effect(
  "keeps the last good list while an agent fails, and waits five minutes to ask again",
  () =>
    Effect.gen(function* () {
      const before = yield* makeStore();
      yield* before.names;

      // The next start of the server, with only the file left.
      const { store, names, reads, answers } = yield* makeStore();
      yield* TestClock.adjust("2 hours");
      answers.claudeAgent = agentFailed("claudeAgent", "Could not resolve host: example.com");
      yield* store.refresh;
      const { sources } = yield* store.current;
      assert.deepStrictEqual(yield* names, ["first"]);
      assert.deepStrictEqual(
        sources.map(({ state, readAt, message }) => ({ state, readAt, message })),
        [
          {
            state: "saved",
            readAt: "1970-01-01T00:00:00.000Z",
            message: "Could not resolve host: example.com",
          },
        ],
      );
      yield* TestClock.adjust("4 minutes");
      yield* names;
      assert.strictEqual(reads.length, 1);
      answers.claudeAgent = "second";
      yield* TestClock.adjust("2 minutes");
      yield* store.upToDate;
      assert.deepStrictEqual(yield* names, ["second"]);
      assert.strictEqual((yield* store.current).sources[0]?.state, "fresh");
    }).pipe(Effect.scoped, Effect.provide(layerStore)),
);

it.effect("saves what one agent answers when the other doesn't", () =>
  Effect.gen(function* () {
    const { store, answers } = yield* makeStore(["claudeAgent", "codex"]);
    answers.codex = agentFailed("codex", "It broke.");
    assert.deepStrictEqual(
      (yield* store.current).sources.map(({ state }) => state),
      ["fresh", "failed"],
    );
    const next = yield* makeStore(["claudeAgent", "codex"]);
    yield* next.store.refresh;
    assert.sameMembers([...(yield* next.names)], ["first", "first"]);
    answers.codex = agentMissing("codex");
    yield* TestClock.adjust("1 second");
    yield* store.refresh;
    // An agent that isn't here has no plugins to offer.
    assert.strictEqual((yield* store.current).sources.length, 1);
  }).pipe(Effect.scoped, Effect.provide(layerStore)),
);

it.effect.each(["", "{", '{"version":2}', '{"version":1,"claudeAgent":{"entries":"no"}}'])(
  "reads the lists anew when its file is broken: %j",
  (contents) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = yield* cacheFile;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, contents);
      const { names } = yield* makeStore();
      assert.deepStrictEqual(yield* names, ["first"]);
      assert.include(yield* fs.readFileString(file), "first@claudeAgent");
    }).pipe(Effect.scoped, Effect.provide(layerStore)),
);

it.effect("comes back from its file after its memory was let go", () =>
  Effect.gen(function* () {
    const { store, names, reads } = yield* makeStore();
    yield* names;
    yield* store.release;
    assert.deepStrictEqual(yield* names, ["first"]);
    assert.strictEqual(reads.length, 1);
    yield* store.outdate("claudeAgent");
    yield* store.upToDate;
    assert.strictEqual(reads.length, 2);
  }).pipe(Effect.scoped, Effect.provide(layerStore)),
);

it.effect(
  "shows what a look inside found without merging again, and keeps it after a reading",
  () =>
    Effect.gen(function* () {
      const { store } = yield* makeStore();
      const parts = store.current.pipe(
        Effect.map(({ library }) => library.rows.map(({ item }) => item.parts)),
      );
      const before = (yield* store.current).library;
      assert.deepStrictEqual(yield* parts, [undefined]);
      yield* store.saw(before.rows[0]!.item.id, ["skills", "mcp"]);
      assert.deepStrictEqual(yield* parts, [["mcp", "skills"]]);
      assert.strictEqual((yield* store.current).library, before);
      yield* TestClock.adjust("1 second");
      yield* store.refresh;
      assert.deepStrictEqual(yield* parts, [["mcp", "skills"]]);
      assert.notStrictEqual((yield* store.current).library, before);
    }).pipe(Effect.scoped, Effect.provide(layerStore)),
);
