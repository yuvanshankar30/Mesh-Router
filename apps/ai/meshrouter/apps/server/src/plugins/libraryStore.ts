/**
 * Keeps the agents' lists: in memory while the page is used, on disk for the next start. An old
 * list is served at once and renewed behind it; nothing is read before somebody opens the page.
 */
import type { PluginPart, PluginSourceState } from "@meshrouter/contracts/plugins";
import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import { writeFileStringAtomically } from "@meshrouter/shared/atomicWrite";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import {
  AgentLibrary,
  type AgentLibraries,
  type Library,
  mergeLibraries,
  showParts,
  PLUGIN_AGENTS,
  type PluginAgent,
} from "./library.ts";
import type { PluginAccount, PluginAgentError } from "./pluginAccounts.ts";

const FRESH_MS = 60 * 60_000;
const RETRY_MS = 5 * 60_000;

const SavedLibraries = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    claudeAgent: Schema.optionalKey(AgentLibrary),
    codex: Schema.optionalKey(AgentLibrary),
  }),
);
const decodeSaved = Schema.decodeEffect(SavedLibraries);
const encodeSaved = Schema.encodeEffect(SavedLibraries);

interface AgentState {
  readonly library?: AgentLibrary | undefined;
  /** The last try, when it failed. */
  readonly failure?: { readonly error: PluginAgentError; readonly at: number } | undefined;
  /** When the last try started. */
  readonly triedAt?: number;
}

export interface CurrentLibrary {
  readonly library: Library;
  readonly libraries: AgentLibraries;
  readonly sources: ReadonlyArray<PluginSourceState>;
}

export const makeLibraryStore = Effect.fn("Plugins.makeLibraryStore")(function* <E, R>(input: {
  readonly scope: Scope.Scope;
  readonly accounts: Effect.Effect<ReadonlyArray<PluginAccount>, E, R>;
  readonly read: (
    agent: PluginAgent,
    accounts: ReadonlyArray<PluginAccount>,
  ) => Effect.Effect<AgentLibrary, PluginAgentError, R>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const file = path.join(stateDir, "plugins", "library.json");
  const turn = yield* Semaphore.make(1);
  const loading = yield* Semaphore.make(1);
  let states: { readonly [agent in PluginAgent]?: AgentState } = {};
  let loaded = false;
  let merged: { readonly key: string; readonly library: Library } | undefined;
  const seen = new Map<string, ReadonlyArray<PluginPart>>();
  /** Changes to each agent's plugins, and how many of them its last reading began after. */
  const changes = { claudeAgent: 0, codex: 0 };
  const read = { claudeAgent: 0, codex: 0 };

  const set = (agent: PluginAgent, state: AgentState) => {
    states = { ...states, [agent]: state };
    merged = undefined;
  };

  const load = loading.withPermits(1)(
    Effect.suspend(() => {
      if (loaded) return Effect.void;
      return fs.readFileString(file).pipe(
        Effect.flatMap(decodeSaved),
        Effect.orElseSucceed(() => undefined),
        Effect.map((saved) => {
          loaded = true;
          for (const agent of PLUGIN_AGENTS) {
            const library = saved?.[agent];
            if (library !== undefined && states[agent]?.library === undefined) {
              set(agent, { ...states[agent], library });
            }
          }
        }),
      );
    }),
  );

  const save = Effect.suspend(() =>
    encodeSaved({
      version: 1,
      ...(states.claudeAgent?.library && { claudeAgent: states.claudeAgent.library }),
      ...(states.codex?.library && { codex: states.codex.library }),
    }),
  ).pipe(
    Effect.flatMap((contents) => writeFileStringAtomically({ filePath: file, contents })),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.catch(() => Effect.logWarning("The plugin library could not be saved.")),
  );

  const isStale = (agent: PluginAgent, accounts: ReadonlyArray<PluginAccount>, now: number) => {
    const state = states[agent];
    const library = state?.library;
    const homes = accounts.filter((account) => account.agent === agent).map(({ home }) => home);
    if (homes.length === 0) return false;
    if (read[agent] !== changes[agent]) return true;
    if (
      state?.failure !== undefined &&
      now >= state.failure.at &&
      now - state.failure.at < RETRY_MS
    ) {
      return false;
    }
    return (
      library === undefined ||
      // A clock set back must not keep a list forever.
      now < library.readAt ||
      now - library.readAt >= FRESH_MS ||
      library.homes.join("\n") !== homes.join("\n")
    );
  };

  /** Reads the lists that need it. `askedAt`: every list not read since then. */
  const renew = Effect.fn("Plugins.renewLibrary")(function* (askedAt?: number) {
    yield* load;
    const accounts = yield* input.accounts;
    const now = yield* Clock.currentTimeMillis;
    const due = PLUGIN_AGENTS.filter((agent) =>
      askedAt === undefined
        ? isStale(agent, accounts, now)
        : accounts.some((account) => account.agent === agent) &&
          (states[agent]?.triedAt ?? -1) < askedAt,
    );
    if (due.length === 0) return;
    for (const agent of due) read[agent] = changes[agent];
    yield* Effect.forEach(
      due,
      (agent) =>
        input
          .read(
            agent,
            accounts.filter((account) => account.agent === agent),
          )
          .pipe(
            Effect.matchEffect({
              onSuccess: (library) => Effect.sync(() => set(agent, { library, triedAt: now })),
              onFailure: (error) =>
                Effect.map(Clock.currentTimeMillis, (at) =>
                  set(agent, {
                    // Without the agent there is nothing to install its plugins with.
                    library: error.state === "missing" ? undefined : states[agent]?.library,
                    failure: { error, at },
                    triedAt: now,
                  }),
                ),
            }),
          ),
      { concurrency: "unbounded", discard: true },
    );
    yield* save;
  });
  // In the service's scope: a page that closes does not throw away a list half read.
  const start = (askedAt?: number) =>
    turn.withPermits(1)(renew(askedAt)).pipe(Effect.forkIn(input.scope));

  const current = Effect.fn("Plugins.currentLibrary")(function* () {
    yield* load;
    const accounts = yield* input.accounts;
    const now = yield* Clock.currentTimeMillis;
    const stale = PLUGIN_AGENTS.filter((agent) => isStale(agent, accounts, now));
    if (stale.length > 0) {
      const renewing = yield* start();
      if (stale.some((agent) => states[agent]?.library === undefined)) yield* Fiber.join(renewing);
    }
    const here = PLUGIN_AGENTS.filter((agent) =>
      accounts.some((account) => account.agent === agent),
    );
    const libraries: AgentLibraries = Object.fromEntries(
      here.map((agent) => [agent, states[agent]?.library]),
    );
    const key = here.join();
    if (merged?.key !== key) merged = { key, library: mergeLibraries(libraries, seen) };
    const sources = here.flatMap((agent): ReadonlyArray<PluginSourceState> => {
      const state = states[agent];
      const { library, failure } = state ?? {};
      if (failure?.error.state === "missing") return [];
      return [
        {
          driver: ProviderDriverKind.make(agent),
          state:
            failure === undefined && library !== undefined ? "fresh" : library ? "saved" : "failed",
          ...(library === undefined
            ? {}
            : { readAt: DateTime.formatIso(DateTime.makeUnsafe(library.readAt)) }),
          ...(failure === undefined ? {} : { message: failure.error.message }),
        },
      ];
    });
    return { library: merged.library, libraries, sources } satisfies CurrentLibrary;
  });

  return {
    current: current(),
    /** Reads every list again and waits for it. Several asking at once share one reading. */
    refresh: Clock.currentTimeMillis.pipe(Effect.flatMap(start), Effect.flatMap(Fiber.join)),
    /** The lists as of now, for a change that must not work from an old one. */
    upToDate: start().pipe(Effect.flatMap(Fiber.join), Effect.andThen(current())),
    /** Reads this agent's list again the next time somebody asks. */
    outdate: (agent: PluginAgent) =>
      Effect.sync(() => {
        changes[agent] += 1;
      }),
    /** Remembers what a look inside found, for the sections and filters. */
    saw: (id: string, parts: ReadonlyArray<PluginPart>) =>
      Effect.sync(() => {
        seen.set(id, parts);
        const row = merged?.library.byId.get(id);
        if (row !== undefined) showParts(row, parts);
      }),
    release: turn.withPermits(1)(
      Effect.sync(() => {
        states = Object.fromEntries(
          Object.entries(states).map(([agent, { library: _library, ...rest }]) => [agent, rest]),
        );
        merged = undefined;
        loaded = false;
      }),
    ),
  };
});
