/**
 * What a plugin would put on this computer for each agent, with the plugins that come along, and a
 * digest that stands for exactly those files. A look runs nothing of it.
 */
import type { PluginContents } from "@meshrouter/contracts/plugins";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import {
  type LibraryRow,
  PLUGIN_AGENTS,
  type PluginAgent,
  type PluginEntry,
  type PluginLocation,
} from "./library.ts";
import {
  folderPluginFiles,
  joinContents,
  type PluginFiles,
  readPluginContents,
  sha256,
  withGitPluginFiles,
} from "./pluginFiles.ts";

const KEPT_MS = 60 * 60_000;
const KEPT = 100;
/** More than this many plugins that come along is no longer something to look through. */
const MAX_DEPENDENCIES = 30;

type OwnContents = ReturnType<typeof joinContents>;

/** One entry's own files, read for one agent. */
interface OwnLook {
  readonly contents: OwnContents;
  readonly dependencies: ReadonlyArray<string>;
  readonly declares: PluginEntry["declares"];
  readonly stamp: string;
}

export interface PluginLook {
  readonly contents: PluginContents;
  /** The plugin itself and what comes along, as one agent reads them, by the agent's name. */
  readonly parts: ReadonlyMap<string, OwnContents>;
  /** The parts their marketplaces name in their place, needed to read them again. */
  readonly declares: ReadonlyMap<string, PluginEntry["declares"]>;
}

/** The entry an account has for a dependency, or nothing when no marketplace lists it. */
export type FindEntry<E, R> = (pluginId: string) => Effect.Effect<PluginEntry | undefined, E, R>;

/** Whether what one agent would install is what the person saw. */
export const sameForAgent = (seen: string, now: string | undefined, agent: PluginAgent) => {
  const own = (digest: string | undefined) =>
    digest?.split(" ").find((one) => one.startsWith(`${agent}:`));
  return own(seen) !== undefined && own(seen) === own(now);
};

/** What a plugin starts, for comparing the copy that came with the one shown. */
export const whatRuns = ({ hooks, mcpServers, lspServers, programs }: OwnContents) =>
  [hooks, mcpServers, lspServers, programs]
    .flatMap((list, index) => list.map((one) => `${index} ${JSON.stringify(one)}`))
    .toSorted()
    .join("\n");

const toText = (value: unknown) => JSON.stringify(value) ?? "";

// A branch is no fixed place, and a folder can change at any time.
const keyOf = (agent: PluginAgent, { location, declares, marketplace }: PluginEntry) =>
  location.type !== "git" || location.commit === undefined
    ? undefined
    : JSON.stringify([agent, location, declares ?? {}, marketplace]);

export const makePluginLooks = () => {
  const kept = new Map<string, { readonly at: number; readonly value: OwnLook }>();

  const known = Effect.fnUntraced(function* (agent: PluginAgent, entry: PluginEntry) {
    const key = keyOf(agent, entry);
    const found = key === undefined ? undefined : kept.get(key);
    return found !== undefined && (yield* Clock.currentTimeMillis) - found.at < KEPT_MS
      ? found.value
      : undefined;
  });

  /** Reads one place for the agents that would install from it. */
  const readPlace = Effect.fnUntraced(function* (
    location: PluginLocation,
    readers: ReadonlyArray<readonly [PluginAgent, PluginEntry]>,
  ) {
    const readAll = Effect.fnUntraced(function* (files: PluginFiles) {
      const stamp = yield* files.stamp;
      return yield* Effect.forEach(
        readers,
        Effect.fnUntraced(function* ([agent, { marketplace, declares }]) {
          const own = yield* readPluginContents(files, { agent, marketplace, declares });
          return [agent, { ...own, declares, stamp }] as const;
        }),
      );
    });
    const looks =
      location.type === "git"
        ? yield* withGitPluginFiles(location, readAll)
        : location.type === "folder"
          ? yield* readAll(yield* folderPluginFiles(location.root, location.path))
          : [];
    const at = yield* Clock.currentTimeMillis;
    for (const [index, [agent, value]] of looks.entries()) {
      const key = keyOf(agent, readers[index]![1]);
      if (key === undefined) continue;
      kept.delete(key);
      kept.set(key, { at, value });
    }
    for (const oldest of kept.keys()) {
      if (kept.size <= KEPT) break;
      kept.delete(oldest);
    }
    return looks;
  });

  const lookWith = Effect.fnUntraced(function* <E, R>(
    entries: LibraryRow["entries"],
    find: FindEntry<E, R>,
    keptOnly: boolean,
  ) {
    const own = new Map<PluginAgent, OwnLook>();
    const places = new Map<string, Array<readonly [PluginAgent, PluginEntry]>>();
    for (const agent of PLUGIN_AGENTS) {
      const entry = entries[agent];
      if (entry === undefined) continue;
      if (entry.location.type === "agent") return undefined;
      const before = yield* known(agent, entry);
      if (before !== undefined) {
        own.set(agent, before);
        continue;
      }
      if (keptOnly) return undefined;
      const place = toText(entry.location);
      places.set(place, [...(places.get(place) ?? []), [agent, entry]]);
    }
    for (const readers of places.values()) {
      for (const [agent, look] of yield* readPlace(readers[0]![1].location, readers)) {
        own.set(agent, look);
      }
    }

    const root = entries.claudeAgent?.pluginId;
    const along = new Map<string, OwnLook | undefined>();
    let next = own.get("claudeAgent")?.dependencies ?? [];
    let tooMany = false;
    while (next.length > 0) {
      const ids = [...new Set(next)].filter((id) => id !== root && !along.has(id));
      tooMany ||= along.size + ids.length > MAX_DEPENDENCIES;
      const looks = yield* Effect.forEach(
        ids.slice(0, MAX_DEPENDENCIES - along.size),
        Effect.fnUntraced(function* (id) {
          const entry = yield* find(id);
          if (entry === undefined || entry.blocked || entry.location.type === "agent") {
            return [id, undefined] as const;
          }
          const before = yield* known("claudeAgent", entry);
          if (before !== undefined || keptOnly) return [id, before] as const;
          const read = yield* readPlace(entry.location, [["claudeAgent", entry]]).pipe(
            Effect.orElseSucceed(() => []),
          );
          return [id, read[0]?.[1]] as const;
        }),
        { concurrency: 3 },
      );
      for (const [id, look] of looks) along.set(id, look);
      if (keptOnly && looks.some(([, look]) => look === undefined)) return undefined;
      next = looks.flatMap(([, look]) => look?.dependencies ?? []);
    }

    const dependencies = [...along].map(([pluginId, look]) => ({
      pluginId,
      ...(look?.contents ?? { ...joinContents([]), complete: false }),
    }));
    const missing = [
      ...dependencies.filter(({ complete }) => !complete).map(({ pluginId }) => pluginId),
      ...(tooMany ? ["…"] : []),
    ];
    const joined = joinContents([...own.values()].map(({ contents }) => contents));
    const unread = [...(joined.unread ?? []), ...missing];
    const digest = [...own]
      .map(([agent, look]) => {
        const others =
          agent === "claudeAgent"
            ? [...along].map(([id, one]) => [id, one?.stamp ?? null]).toSorted()
            : [];
        const declares = entries[agent]!.declares ?? {};
        return `${agent}:${sha256(toText([look.stamp, declares, others]))}`;
      })
      .join(" ");
    const main = entries.claudeAgent ?? entries.codex;
    const contents: PluginContents = {
      ...joined,
      complete: joined.complete && missing.length === 0,
      ...(unread.length === 0 ? {} : { unread }),
      ...(main?.commit === undefined ? {} : { commit: main.commit }),
      ...(dependencies.length === 0 ? {} : { dependencies }),
      digest,
    };
    const parts = new Map<string, OwnContents>();
    const declares = new Map<string, PluginEntry["declares"]>();
    for (const [agent, look] of own) {
      const { pluginId, declares: declared } = entries[agent]!;
      parts.set(pluginId, look.contents);
      declares.set(pluginId, declared);
    }
    for (const [id, look] of along) {
      if (look === undefined) continue;
      parts.set(id, look.contents);
      declares.set(id, look.declares);
    }
    return { contents, parts, declares } satisfies PluginLook;
  });

  return {
    /** Undefined when only the agent itself can fetch the files. */
    look: <E, R>(entries: LibraryRow["entries"], find: FindEntry<E, R>) =>
      lookWith(entries, find, false),
    /** The same, only when everything was read before and can't have changed since. */
    kept: <E, R>(entries: LibraryRow["entries"], find: FindEntry<E, R>) =>
      lookWith(entries, find, true),
    release: Effect.sync(() => kept.clear()),
  };
};
export type PluginLooks = ReturnType<typeof makePluginLooks>;
