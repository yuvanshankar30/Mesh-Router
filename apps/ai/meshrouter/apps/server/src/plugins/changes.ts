/**
 * Every change the page makes to the agents, one after another. The agent does the work; this
 * decides whether it may, for which accounts, and says how it went.
 */
import {
  type PluginBlock,
  type PluginsChange,
  type PluginsChangeResult,
  PluginsError,
} from "@t3tools/contracts/plugins";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import * as Claude from "./claudePlugins.ts";
import * as Codex from "./codexPlugins.ts";
import type { LibraryRow, PluginAgent, PluginEntry } from "./library.ts";
import type { CurrentLibrary } from "./libraryStore.ts";
import {
  AGENT_NAMES,
  isPluginAgentError,
  type PluginAccount,
  type PluginAgentError,
  toPluginsError,
} from "./pluginAccounts.ts";

type Result = PluginsChangeResult["results"][number];
type Connect = PluginsChangeResult["connect"];
interface Done {
  readonly pluginId?: string;
  readonly needsSetup?: boolean;
  readonly connect?: Connect;
  readonly name?: string | undefined;
}

/** The same question for either agent. */
const perAgent = <A, E1, R1, E2, R2>(
  { agent }: PluginAccount,
  claude: () => Effect.Effect<A, E1, R1>,
  codex: () => Effect.Effect<A, E2, R2>,
): Effect.Effect<A, E1 | E2, R1 | R2> => (agent === "claudeAgent" ? claude() : codex());

const PLUGIN_ID = /^[^\s@\-/\\][^\s@/\\]*@[^\s@\-/\\][^\s@/\\]*$/;
const MARKETPLACE_NAME = /^[^\s@\-/\\][^\s@/\\]*$/;

const invalid = (message: string) => new PluginsError({ reason: "invalid", message });
const changed = () =>
  new PluginsError({
    reason: "changed",
    message: "The plugin changed while you were looking. Look at it again first.",
  });

const BLOCKED: Readonly<Record<PluginBlock, string>> = {
  command:
    "Its marketplace makes it by running a command, which MeshRouter doesn't do. Install it in the agent itself.",
  policy: "It is not allowed on this account.",
  agent: "It is another agent's plugin.",
};
const blocked = (block: PluginBlock) =>
  new PluginsError({ reason: "blocked", message: BLOCKED[block] });

/** Refuses anything an agent could take for an option of its command. */
export const checkPluginId = (pluginId: string) =>
  PLUGIN_ID.test(pluginId)
    ? Effect.succeed(pluginId)
    : Effect.fail(invalid("This is not the name of a plugin."));

/**
 * A marketplace address as each agent takes it. Refuses what is not encrypted, holds a password or
 * could be read as an option.
 */
export const marketplaceSource = Effect.fn("Plugins.marketplaceSource")(function* (
  written: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const source = written.trim();
  if (source.startsWith("-") || /[\u0000-\u001f]/.test(source)) {
    return yield* invalid("This is not an address MeshRouter can use.");
  }
  const github = /^([\w][\w.-]*\/[\w][\w.-]*)(?:@([\w][\w./-]*))?$/.exec(source);
  if (github !== null) {
    const [, repository, ref] = github;
    return {
      claudeAgent: source,
      codex: ref === undefined ? repository! : `${repository}#${ref}`,
    };
  }
  if (/^(?:[/~\\]|[A-Za-z]:[\\/])/.test(source)) {
    const folder = expandHomePath(source, yield* HostProcess.HomeDirectory);
    const real = yield* fs.realPath(folder).pipe(Effect.orElseSucceed(() => undefined));
    if (real === undefined || !path.isAbsolute(folder)) {
      return yield* invalid("There is no folder at this path.");
    }
    const files = [
      path.join(real, ".claude-plugin", "marketplace.json"),
      path.join(real, ".agents", "plugins", "marketplace.json"),
    ];
    for (const file of files) {
      if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) {
        return { claudeAgent: real, codex: real };
      }
    }
    return yield* invalid(
      "This folder is not a marketplace: it has no .claude-plugin/marketplace.json.",
    );
  }
  if (/\s/.test(source)) return yield* invalid("An address has no spaces.");
  if (/^http:/i.test(source)) return yield* invalid("Use an https address.");
  if (/^https:\/\//i.test(source)) {
    if (!URL.canParse(source)) return yield* invalid("This is not a complete address.");
    const { username, password } = new URL(source);
    if (username !== "" || password !== "") {
      return yield* invalid("Leave the name and password out of the address.");
    }
    return { claudeAgent: source, codex: source };
  }
  if (/^ssh:\/\//i.test(source)) {
    if (/^ssh:\/\/[^/@]*:[^/@]*@/i.test(source)) {
      return yield* invalid("Leave the name and password out of the address.");
    }
    if (/^ssh:\/\/(?:[\w.][\w.-]*@)?[\w][\w.-]*(?::\d+)?\/[^\s]+$/i.test(source)) {
      return { claudeAgent: source, codex: source };
    }
  }
  if (/^git@[\w][\w.-]*:[\w][^\s]*$/.test(source)) return { claudeAgent: source, codex: source };
  return yield* invalid("Enter owner/name, an https or ssh git address, or a folder.");
});

/** Installs for one account, adding the marketplace there first when it has to. */
const installFor = Effect.fnUntraced(function* (
  account: PluginAccount,
  row: LibraryRow,
  commit: string | undefined,
  libraries: CurrentLibrary["libraries"],
  scope: Scope.Scope,
) {
  const listed = row.entries[account.agent];
  if (listed === undefined) return yield* blocked("agent");
  if (listed.blocked !== undefined) return yield* blocked(listed.blocked);
  // The other agent can have its own, older copy of the marketplace.
  if (listed.commit !== commit) {
    return yield* new PluginsError({
      reason: "changed",
      message: `${AGENT_NAMES[account.agent]} lists another version of it. Update its marketplace first.`,
    });
  }
  const has = (library: CurrentLibrary["libraries"][PluginAgent]) =>
    library?.marketplaces
      .find(({ home }) => home === account.home)
      ?.list.some(({ name }) => name === listed.marketplace) === true;
  const add = listed.addFrom !== undefined && !has(libraries[account.agent]);
  /** The entry this account installs from, which must be what the person saw. */
  const same = (entry: PluginEntry | undefined) =>
    entry === undefined || entry.commit !== commit
      ? Effect.fail(changed())
      : entry.blocked !== undefined
        ? Effect.fail(blocked(entry.blocked))
        : Effect.succeed(entry);

  if (account.agent === "claudeAgent") {
    if (add) yield* Claude.addClaudeMarketplace(account, listed.addFrom!);
    if (listed.addFrom !== undefined) {
      const now = yield* Claude.currentClaudeEntry(account, listed.marketplace, listed.pluginId);
      if (!now.added) return yield* changed();
      yield* same(now.entry);
    }
    const { needsSetup } = yield* Claude.installClaudePlugin(account, listed.pluginId);
    return { pluginId: listed.pluginId, needsSetup } satisfies Done;
  }
  if (add) yield* Codex.addCodexMarketplace(account, scope, listed.addFrom!);
  // Codex installs from a file, and each account has its own.
  const own = yield* Codex.readCodexLibrary([account], scope);
  const entry = yield* same(own.entries.find(({ pluginId }) => pluginId === listed.pluginId));
  const { connect } = yield* Codex.installCodexPlugin(account, scope, entry);
  return { pluginId: listed.pluginId, connect } satisfies Done;
});

export interface ChangeOutcome {
  readonly result: PluginsChangeResult;
  /** Accounts whose plugins are other ones now. */
  readonly touched: ReadonlyArray<PluginAccount>;
}

/** Runs the change for each account. One that fails does not stop the others. */
const forAccounts = Effect.fnUntraced(function* <R>(
  accounts: ReadonlyArray<PluginAccount>,
  targets: ReadonlyArray<ProviderInstanceId>,
  run: (account: PluginAccount) => Effect.Effect<Done, PluginsError | PluginAgentError, R>,
) {
  const results: Array<Result> = [];
  const connect: Array<Connect[number]> = [];
  const touched: Array<PluginAccount> = [];
  let name: string | undefined;
  let failure: PluginsError | undefined;
  for (const targetId of new Set(targets)) {
    const account = accounts.find(
      ({ id, others }) => id === targetId || others.some((other) => other.id === targetId),
    );
    if (account === undefined) {
      const error = new PluginsError({
        reason: "not-ready",
        message: "This account is not there any more, or it is switched off.",
      });
      failure ??= error;
      results.push({ targetId, ok: false, message: error.message });
      continue;
    }
    const done = yield* Effect.result(run(account));
    touched.push(account);
    if (done._tag === "Failure") {
      const error = isPluginAgentError(done.failure) ? toPluginsError(done.failure) : done.failure;
      failure ??= error;
      results.push({ targetId, ok: false, message: error.message });
      continue;
    }
    const value = done.success;
    name ??= value.name;
    connect.push(...(value.connect ?? []));
    results.push({
      targetId,
      ok: true,
      ...(value.pluginId === undefined ? {} : { pluginId: value.pluginId }),
      ...(value.needsSetup === undefined ? {} : { needsSetup: value.needsSetup }),
    });
  }
  if (failure !== undefined && results.every(({ ok }) => !ok)) {
    return { failure, touched };
  }
  const result: PluginsChangeResult = { ...(name === undefined ? {} : { name }), results, connect };
  return { result, touched };
});

/** One change to an agent's plugins or marketplaces. */
export const runAgentChange = Effect.fn("Plugins.runChange")(function* (
  change: Exclude<PluginsChange, { readonly type: "skill.add" | "skill.remove" }>,
  input: {
    readonly accounts: ReadonlyArray<PluginAccount>;
    readonly upToDate: Effect.Effect<CurrentLibrary, PluginsError>;
    readonly scope: Scope.Scope;
  },
) {
  const { accounts, scope } = input;
  switch (change.type) {
    case "install": {
      const { library, libraries } = yield* input.upToDate;
      const row = library.byId.get(change.id);
      if (row === undefined) {
        return yield* new PluginsError({
          reason: "not-found",
          message: "This plugin is not in the library any more.",
        });
      }
      const shown = (row.entries.claudeAgent ?? row.entries.codex)!;
      if (shown.commit !== change.commit) return yield* changed();
      return yield* forAccounts(accounts, change.targets, (account) =>
        installFor(account, row, change.commit, libraries, scope),
      );
    }
    case "enable":
    case "disable":
    case "update":
    case "remove": {
      const pluginId = yield* checkPluginId(change.pluginId);
      return yield* forAccounts(accounts, [change.targetId], (account) =>
        perAgent(
          account,
          () =>
            Effect.as(Claude.changeClaudePlugin(account, change.type, pluginId), {
              pluginId,
            } as Done),
          () =>
            Effect.map(
              Codex.changeCodexPlugin(account, scope, change.type, pluginId),
              ({ connect }): Done => ({ pluginId, connect }),
            ),
        ),
      );
    }
    case "configure": {
      const pluginId = yield* checkPluginId(change.pluginId);
      if (change.values.length === 0) return yield* invalid("There is nothing to save.");
      // Claude Code takes one line per value.
      if (change.values.some(({ value }) => /[\r\n\0]/.test(value))) {
        return yield* invalid("A value has to be on one line.");
      }
      return yield* forAccounts(accounts, [change.targetId], (account) =>
        perAgent(
          account,
          () =>
            Effect.map(
              Claude.configureClaudePlugin(account, pluginId, change.values),
              ({ needsSetup }): Done => ({ pluginId, needsSetup }),
            ),
          () => Effect.fail(invalid("Codex plugins have no settings of this kind.")),
        ),
      );
    }
    case "marketplace.add": {
      const source = yield* marketplaceSource(change.source);
      return yield* forAccounts(accounts, change.targets, (account) =>
        perAgent(
          account,
          () =>
            Effect.map(Claude.addClaudeMarketplace(account, source.claudeAgent), (name): Done => ({
              name,
            })),
          () =>
            Effect.map(Codex.addCodexMarketplace(account, scope, source.codex), (name): Done => ({
              name,
            })),
        ),
      );
    }
    case "marketplace.update":
    case "marketplace.remove": {
      const { name, type } = change;
      if (!MARKETPLACE_NAME.test(name)) {
        return yield* invalid("This is not the name of a marketplace.");
      }
      const remove = type === "marketplace.remove";
      return yield* forAccounts(accounts, change.targets, (account) =>
        perAgent(
          account,
          () =>
            (remove ? Claude.removeClaudeMarketplace : Claude.updateClaudeMarketplace)(
              account,
              name,
            ),
          () =>
            (remove ? Codex.removeCodexMarketplace : Codex.updateCodexMarketplace)(
              account,
              scope,
              name,
            ),
        ).pipe(Effect.as({ name } as Done)),
      );
    }
  }
});
