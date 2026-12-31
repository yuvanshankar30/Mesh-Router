/**
 * Every change the page makes to the agents, one after another. The agent does the work; this
 * decides whether it may, for which accounts, and says how it went.
 */
import {
  type PluginBlock,
  type PluginsChange,
  type PluginsChangeResult,
  PluginsError,
} from "@meshrouter/contracts/plugins";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { expandHomePath } from "@meshrouter/provider-core/server/pathExpansion";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import * as Claude from "./claudePlugins.ts";
import * as Codex from "./codexPlugins.ts";
import { isPluginName, type LibraryRow, type PluginEntry } from "./library.ts";
import type { CurrentLibrary } from "./libraryStore.ts";
import {
  AGENT_NAMES,
  isPluginAgentError,
  type PluginAccount,
  type PluginAgentError,
  toPluginsError,
} from "./pluginAccounts.ts";
import { folderPluginFiles, readPluginContents } from "./pluginFiles.ts";
import { type PluginLook, type PluginLooks, sameForAgent, whatRuns } from "./pluginLook.ts";

type Result = PluginsChangeResult["results"][number];
type Connect = PluginsChangeResult["connect"];
interface Done {
  readonly pluginId?: string;
  readonly needsSetup?: boolean;
  readonly connect?: Connect;
  readonly name?: string | undefined;
  readonly message?: string | undefined;
  readonly also?: ReadonlyArray<string>;
}

/** The same question for either agent. */
const perAgent = <A, E1, R1, E2, R2>(
  { agent }: PluginAccount,
  claude: () => Effect.Effect<A, E1, R1>,
  codex: () => Effect.Effect<A, E2, R2>,
): Effect.Effect<A, E1 | E2, R1 | R2> => (agent === "claudeAgent" ? claude() : codex());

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
  pluginId.split("@").length === 2 && pluginId.split("@").every(isPluginName)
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

const FILES_UNREAD = "It is installed, but MeshRouter could not check its files.";
const OTHER_FILES =
  "It came with other files than the ones you saw, so it is switched off. Look at it again before you switch it on.";
const stillOn = (agent: PluginAccount["agent"], pluginIds: ReadonlyArray<string>) => {
  const names = pluginIds.map((id) => id.slice(0, id.lastIndexOf("@"))).join(", ");
  return `It came with other files than the ones you saw, and ${AGENT_NAMES[agent]} could not switch these off: ${names}. Switch them off or remove them in ${AGENT_NAMES[agent]}.`;
};

/** What this account has installed, and the folder each runs from. */
export const listInstalled = (account: PluginAccount, scope: Scope.Scope) =>
  perAgent(
    account,
    () => Claude.listClaudeInstalled(account),
    () => Codex.listCodexInstalled(account, scope),
  );

/**
 * Runs an install or update, then compares what came with what the person saw: a branch or a folder
 * can change until the last moment. Anything else that came is switched off again.
 */
const checkedAfter = Effect.fnUntraced(function* <E, R>(
  account: PluginAccount,
  entry: PluginEntry,
  look: PluginLook | undefined,
  scope: Scope.Scope,
  run: Effect.Effect<Done, E, R>,
) {
  const { pluginId } = entry;
  const before = yield* Effect.option(listInstalled(account, scope));
  const done = yield* run;
  const after = yield* Effect.option(listInstalled(account, scope));
  if (before._tag === "None" || after._tag === "None") return { ...done, message: FILES_UNREAD };
  const had = new Map(before.value.map((plugin) => [plugin.pluginId, plugin.folder]));
  const also = after.value.filter(
    (plugin) => plugin.pluginId !== pluginId && !had.has(plugin.pluginId),
  );
  const more: Done = also.length === 0 ? {} : { also: also.map((plugin) => plugin.pluginId) };
  if (look === undefined) return { ...done, ...more };
  const wrong: Array<string> = [];
  for (const plugin of after.value) {
    if (plugin.pluginId !== pluginId && !also.includes(plugin)) continue;
    // Still the copy it had: nothing came.
    if (plugin.folder !== undefined && plugin.folder === had.get(plugin.pluginId)) continue;
    const shown = look.parts.get(plugin.pluginId);
    if (shown === undefined) {
      wrong.push(plugin.pluginId);
      continue;
    }
    // One that could not be read whole was not promised to be only this.
    if (!shown.complete || plugin.folder === undefined) continue;
    const came = yield* Effect.option(
      Effect.flatMap(folderPluginFiles(plugin.folder, ""), (files) =>
        readPluginContents(files, {
          agent: account.agent,
          marketplace: entry.marketplace,
          declares: look.declares.get(plugin.pluginId),
        }),
      ),
    );
    if (came._tag === "None" || whatRuns(came.value.contents) !== whatRuns(shown)) {
      wrong.push(plugin.pluginId);
    }
  }
  if (wrong.length === 0) return { ...done, ...more };
  const unseen = new Set([pluginId, ...wrong]);
  /** Tries each, and again those refused, until none gives way. Returns the ones refused. */
  const switchOff = Effect.fnUntraced(function* (pluginIds: Iterable<string>) {
    let left = [...pluginIds];
    for (let before = left.length + 1; left.length > 0 && left.length < before;) {
      before = left.length;
      left = yield* Effect.filter(left, (one) =>
        perAgent(
          account,
          () => Claude.changeClaudePlugin(account, "disable", one),
          () => Effect.asVoid(Codex.changeCodexPlugin(account, scope, "disable", one)),
        ).pipe(Effect.isFailure),
      );
    }
    return left;
  });
  let refused = yield* switchOff(unseen);
  // An agent keeps a plugin on while another needs it, so those that came along go off too.
  if (refused.length > 0 && also.length > 0) {
    refused = yield* switchOff(new Set([...refused, ...also.map((plugin) => plugin.pluginId)]));
  }
  const now = yield* Effect.option(listInstalled(account, scope));
  const on =
    now._tag === "None"
      ? refused.filter((one) => unseen.has(one))
      : now.value
          .filter((plugin) => plugin.enabled && unseen.has(plugin.pluginId))
          .map((plugin) => plugin.pluginId);
  return {
    ...done,
    ...more,
    message: on.length === 0 ? OTHER_FILES : stillOn(account.agent, on),
  };
});

/** What an account has of a plugin and of those that come with it. */
interface OwnEntries {
  readonly own: PluginEntry | undefined;
  /** False when the account doesn't have the plugin's marketplace. */
  readonly added: boolean;
  readonly find: (
    pluginId: string,
  ) => Effect.Effect<
    PluginEntry | undefined,
    PluginAgentError,
    Effect.Services<ReturnType<typeof Claude.listClaudeInstalled>>
  >;
}

const ownEntries = Effect.fnUntraced(function* (
  account: PluginAccount,
  pluginId: string,
  { library }: CurrentLibrary,
  scope: Scope.Scope,
) {
  const listed = (id: string) => library.byPluginId[account.agent].get(id)?.entries[account.agent];
  if (account.agent === "codex") {
    // Codex installs from a file, and each account has its own.
    const { entries } = yield* Codex.readCodexLibrary([account], scope);
    const own = entries.find((entry) => entry.pluginId === pluginId);
    return { own, added: true, find: () => Effect.undefined } satisfies OwnEntries;
  }
  const current = yield* Claude.currentClaudeEntries(account);
  const read = yield* current(pluginId);
  return {
    // Claude Code's own directory is no marketplace anybody adds.
    own: read.added ? read.entry : listed(pluginId),
    added: read.added,
    find: (id) => Effect.map(current(id), (found) => (found.added ? found.entry : listed(id))),
  } satisfies OwnEntries;
});

interface ChangeInput {
  readonly accounts: ReadonlyArray<PluginAccount>;
  readonly upToDate: Effect.Effect<CurrentLibrary, PluginsError>;
  readonly looks: PluginLooks;
  readonly scope: Scope.Scope;
}

/** Looks at what this account would get now. Undefined when only the agent can fetch it. */
const lookFor = (
  account: PluginAccount,
  entry: PluginEntry,
  find: OwnEntries["find"],
  looks: PluginLooks,
) => looks.look({ [account.agent]: entry }, find);

/** Installs for one account, adding the marketplace there first when it has to. */
const installFor = Effect.fnUntraced(function* (
  account: PluginAccount,
  row: LibraryRow,
  { commit, seen }: { readonly commit?: string | undefined; readonly seen?: string | undefined },
  current: CurrentLibrary,
  { looks, scope }: ChangeInput,
) {
  const listed = row.entries[account.agent];
  if (listed === undefined) return yield* blocked("agent");
  if (listed.blocked !== undefined) return yield* blocked(listed.blocked);
  const pluginId = yield* checkPluginId(listed.pluginId);
  const lists = current.libraries[account.agent]?.marketplaces ?? [];
  const holds = ({ list }: (typeof lists)[number]) =>
    list.some(({ name }) => name === listed.marketplace);
  if (
    listed.addFrom !== undefined &&
    !lists.some((one) => one.home === account.home && holds(one))
  ) {
    yield* perAgent(
      account,
      () => Claude.addClaudeMarketplace(account, listed.addFrom!),
      () => Codex.addCodexMarketplace(account, scope, listed.addFrom!),
    );
  }
  const { own, added, find } = yield* ownEntries(account, pluginId, current, scope);
  if (listed.addFrom !== undefined && !added) {
    return yield* new PluginsError({
      reason: "failed",
      message: `${AGENT_NAMES[account.agent]} did not keep the marketplace ${listed.marketplace}.`,
    });
  }
  /** Each account has its own copy of a marketplace, and one can be older than the one shown. */
  const other = Effect.gen(function* () {
    const shown =
      seen === undefined
        ? undefined
        : yield* lookFor(
            account,
            listed,
            (id) =>
              Effect.succeed(
                current.library.byPluginId[account.agent].get(id)?.entries[account.agent],
              ),
            looks,
          );
    const stillShown =
      seen === undefined
        ? listed.commit === commit
        : sameForAgent(seen, shown?.contents.digest, account.agent);
    return yield* stillShown && lists.some(holds)
      ? new PluginsError({
          reason: "not-ready",
          message: `${account.name} lists another version of it. Update the marketplace ${listed.marketplace} first.`,
        })
      : changed();
  });
  if (own === undefined) return yield* other;
  if (own.blocked !== undefined) return yield* blocked(own.blocked);
  const look = yield* lookFor(account, own, find, looks).pipe(
    // Without `seen` the person was told that nobody could look inside.
    Effect.catch((error) => (seen === undefined ? Effect.undefined : Effect.fail(error))),
  );
  if (
    seen === undefined
      ? own.commit !== commit
      : !sameForAgent(seen, look?.contents.digest, account.agent)
  ) {
    return yield* other;
  }
  return yield* checkedAfter(
    account,
    own,
    seen === undefined ? undefined : look,
    scope,
    perAgent(
      account,
      () =>
        Effect.map(Claude.installClaudePlugin(account, pluginId), ({ needsSetup }): Done => ({
          pluginId,
          needsSetup,
        })),
      () =>
        Effect.map(Codex.installCodexPlugin(account, scope, own), ({ connect }): Done => ({
          pluginId,
          connect,
        })),
    ),
  );
});

/** Renews the marketplace, then updates only when the newest files are the ones the person saw. */
const updateFor = Effect.fnUntraced(function* (
  account: PluginAccount,
  pluginId: string,
  seen: string | undefined,
  { upToDate, looks, scope }: ChangeInput,
) {
  const marketplace = pluginId.slice(pluginId.lastIndexOf("@") + 1);
  yield* perAgent(
    account,
    () => Claude.renewClaudeMarketplace(account, marketplace),
    () => Codex.renewCodexMarketplace(account, scope, marketplace),
  );
  const update = perAgent(
    account,
    () => Effect.as(Claude.changeClaudePlugin(account, "update", pluginId), { pluginId } as Done),
    () =>
      Effect.map(
        Codex.changeCodexPlugin(account, scope, "update", pluginId),
        ({ connect }): Done => ({ pluginId, connect }),
      ),
  );
  const { own, find } = yield* ownEntries(account, pluginId, yield* upToDate, scope);
  if (own === undefined) return seen === undefined ? yield* update : yield* changed();
  const look = seen === undefined ? undefined : yield* lookFor(account, own, find, looks);
  if (seen !== undefined && !sameForAgent(seen, look?.contents.digest, account.agent)) {
    return yield* changed();
  }
  return yield* checkedAfter(account, own, look, scope, update);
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
      ...(value.message === undefined ? {} : { message: value.message }),
      ...(value.also === undefined ? {} : { also: value.also }),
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
  input: ChangeInput,
) {
  const { accounts, scope } = input;
  switch (change.type) {
    case "install": {
      const current = yield* input.upToDate;
      const row = current.library.byId.get(change.id);
      if (row === undefined) {
        return yield* new PluginsError({
          reason: "not-found",
          message: "This plugin is not in the library any more.",
        });
      }
      const shown = (row.entries.claudeAgent ?? row.entries.codex)!;
      if (change.seen === undefined && shown.commit !== change.commit) return yield* changed();
      return yield* forAccounts(accounts, change.targets, (account) =>
        installFor(account, row, change, current, input),
      );
    }
    case "update": {
      const pluginId = yield* checkPluginId(change.pluginId);
      return yield* forAccounts(accounts, [change.targetId], (account) =>
        updateFor(account, pluginId, change.seen, input),
      );
    }
    case "enable":
    case "disable":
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
      if (!isPluginName(name)) {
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
