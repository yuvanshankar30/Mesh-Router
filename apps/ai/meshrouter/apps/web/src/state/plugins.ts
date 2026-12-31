import { WS_METHODS } from "@meshrouter/contracts/rpc";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@meshrouter/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionAtomRuntime } from "../connection/runtime";

/** Bumped when a computer's lists change under the queries that show them. */
const installedRevision = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make(0).pipe(Atom.keepAlive),
);
const libraryRevision = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make(0).pipe(Atom.keepAlive),
);
const bump = (
  registry: AtomRegistry.AtomRegistry,
  revision: Atom.Writable<number>,
): Effect.Effect<void> => Effect.sync(() => registry.update(revision, (count) => count + 1));

const LIBRARY_QUERY = { staleTimeMs: 5 * 60_000, idleTtlMs: 10 * 60_000 } as const;

export const pluginsEnvironment = {
  overview: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:overview",
    tag: WS_METHODS.pluginsOverview,
    ...LIBRARY_QUERY,
    refreshTrigger: ({ environmentId }) => libraryRevision(environmentId),
  }),
  search: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:search",
    tag: WS_METHODS.pluginsSearch,
    ...LIBRARY_QUERY,
    refreshTrigger: ({ environmentId }) => libraryRevision(environmentId),
  }),
  registrySearch: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:registry-search",
    tag: WS_METHODS.pluginsRegistrySearch,
    ...LIBRARY_QUERY,
  }),
  detail: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:detail",
    tag: WS_METHODS.pluginsDetail,
    ...LIBRARY_QUERY,
    refreshTrigger: ({ environmentId }) => libraryRevision(environmentId),
  }),
  /** Needs `providers:manage`: the computer fetches the plugin's files to read them. */
  inspect: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:inspect",
    tag: WS_METHODS.pluginsInspect,
    staleTimeMs: 60 * 60_000,
    idleTtlMs: 10 * 60_000,
    refreshTrigger: ({ environmentId }) => libraryRevision(environmentId),
  }),
  icons: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:icons",
    tag: WS_METHODS.pluginsIcons,
    staleTimeMs: 60 * 60_000,
    idleTtlMs: 30 * 60_000,
  }),
  /** Needs `providers:manage`, like every query and command below. */
  installed: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:installed",
    tag: WS_METHODS.pluginsInstalled,
    staleTimeMs: 30_000,
    idleTtlMs: 10 * 60_000,
    refreshTrigger: ({ environmentId }) => installedRevision(environmentId),
  }),
  options: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:plugins:options",
    tag: WS_METHODS.pluginsOptions,
    refreshTrigger: ({ environmentId }) => installedRevision(environmentId),
  }),
  skillCheck: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:plugins:skill-check",
    tag: WS_METHODS.pluginsSkillCheck,
  }),
  /** Reads the lists again, past what the computer keeps. */
  refresh: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:plugins:refresh",
    tag: WS_METHODS.pluginsRefresh,
    onSuccess: ({ environmentId }, registry) =>
      Effect.andThen(
        bump(registry, libraryRevision(environmentId)),
        bump(registry, installedRevision(environmentId)),
      ),
  }),
  change: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:plugins:change",
    tag: WS_METHODS.pluginsChange,
    // A change that failed on one account may have worked on another.
    onSettled: ({ environmentId, input }, registry) =>
      Effect.andThen(
        bump(registry, installedRevision(environmentId)),
        input.type.startsWith("marketplace.") || input.type === "install" || input.type === "update"
          ? bump(registry, libraryRevision(environmentId))
          : Effect.void,
      ),
  }),
};
