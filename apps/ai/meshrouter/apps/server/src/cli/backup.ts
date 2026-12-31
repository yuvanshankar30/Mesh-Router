// oxlint-disable effecttsgo/node-builtin-import -- backup homes are plain paths handed to node:fs code.
import * as NodeFSP from "node:fs/promises";

import type { ServerSettings } from "@meshrouter/contracts/settings";
import { expandHomePath } from "@meshrouter/provider-core/server/pathExpansion";
import { mergeProviderInstanceEnvironment } from "@meshrouter/provider-core/server/instanceEnvironment";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import packageJson from "../../package.json" with { type: "json" };
import { apiAccountHomePath } from "../apiProviders/apiAccountSettings.ts";
import * as Backup from "../backup/chatBackup.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import { baseDirFlag, resolveCliAuthConfig } from "./config.ts";

class BackupCommandError extends Schema.TaggedError<BackupCommandError>()("BackupCommandError", {
  message: Schema.String,
}) {
  override readonly [Runtime.errorReported] = false;
}

// A failure, so that an update does not go on with a backup that may not last.
export const unsureBackup = (result: { readonly path: string; readonly syncError?: string }) =>
  result.syncError === undefined
    ? undefined
    : new BackupCommandError({
        message: `${result.path} is written, but may not survive a power cut (${result.syncError}). No older backup was removed.`,
      });

const toCommandError = (cause: unknown) =>
  new BackupCommandError({ message: cause instanceof Error ? cause.message : String(cause) });

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: toCommandError });

// Every Claude and Codex folder chats can be in: each account's own, and each API account's.
const findChatHomes = Effect.fn("cli.backup.findChatHomes")(function* (
  settings: ServerSettings,
  stateDir: string,
) {
  const path = yield* Path.Path;
  const userHome = yield* HostProcess.HomeDirectory;
  const hostEnvironment = yield* HostProcess.Environment;
  // The plain Claude and Codex accounts exist even before anything is saved for them.
  const instances = Object.entries({
    claudeAgent: { driver: "claudeAgent" },
    codex: { driver: "codex" },
    ...settings.providerInstances,
  } as ServerSettings["providerInstances"]);

  const homes: Backup.ChatHome[] = [];
  const accounts: Array<{ id: string; driver: string }> = [];
  for (const [id, instance] of instances) {
    accounts.push({ id, driver: instance.driver });
    const kind =
      instance.driver === "claudeAgent" ? "claude" : instance.driver === "codex" ? "codex" : null;
    if (kind === null) continue;
    const environment = yield* mergeProviderInstanceEnvironment(
      instance.environment,
      hostEnvironment,
    );
    const config = instance.config as { readonly homePath?: unknown } | undefined;
    const configured = typeof config?.homePath === "string" ? config.homePath.trim() : "";
    const inherited =
      (kind === "claude" ? environment.CLAUDE_CONFIG_DIR : environment.CODEX_HOME)?.trim() ?? "";
    const home = path.resolve(
      configured
        ? expandHomePath(configured, userHome)
        : inherited || path.join(userHome, kind === "claude" ? ".claude" : ".codex"),
    );
    homes.push({ kind, id, path: home });
  }

  const apiRoot = path.dirname(apiAccountHomePath(path, stateDir, "codex" as never));
  const apiIds = yield* attempt(() =>
    NodeFSP.readdir(apiRoot, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    }),
  );
  for (const entry of apiIds) {
    if (entry.isDirectory()) {
      homes.push({ kind: "api", id: entry.name, path: path.join(apiRoot, entry.name) });
    }
  }

  // Accounts often share one folder; copy it once. API folders stay: each is restored in place.
  const seen = new Set<string>();
  const unique: Backup.ChatHome[] = [];
  const apiFirst = homes.toSorted(
    (left, right) => Number(right.kind === "api") - Number(left.kind === "api"),
  );
  for (const home of apiFirst) {
    const real = yield* attempt(() => NodeFSP.realpath(home.path).catch(() => home.path));
    const key = `${home.kind}\0${real}`;
    if (seen.has(key) || seen.has(`api\0${real}`)) {
      if (home.kind !== "api") continue;
    }
    seen.add(key);
    unique.push(home);
  }
  return { homes: unique, accounts };
});

const runBackup = Effect.fn("cli.backup")(
  function* (flags: {
    readonly baseDir: Option.Option<string>;
    readonly out: Option.Option<string>;
    readonly keep: number;
  }) {
    const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
      quietLogs: true,
      prepareDirectories: false,
      skipPortProbe: true,
    });
    const path = yield* Path.Path;
    const settings = yield* Effect.gen(function* () {
      const report = yield* ServerSettingsModule.readServerSettingsFileReport;
      // Unread settings would silently leave accounts' chats out.
      if (Option.isSome(report) && report.value._tag !== "SkippedProviderInstances") {
        return yield* new BackupCommandError({
          message: `Cannot read ${report.value.settingsPath}, which says where chats are kept.`,
        });
      }
      return yield* ServerSettingsModule.readServerSettingsFromDisk;
    }).pipe(
      Effect.provide(ManagedPolicy.layer.pipe(Layer.provideMerge(ServerConfig.layer(config)))),
    );
    const { homes, accounts } = yield* findChatHomes(settings, config.stateDir);
    const userHome = yield* HostProcess.HomeDirectory;
    const outputDirectory = Option.match(flags.out, {
      onNone: () => path.join(config.baseDir, "backups"),
      onSome: (out) => path.resolve(expandHomePath(out, userHome)),
    });
    const now = DateTime.toDateUtc(yield* DateTime.now);
    const result = yield* attempt(() =>
      Backup.createBackup({
        stateDir: config.stateDir,
        outputDirectory,
        homes,
        accounts,
        appVersion: packageJson.version,
        now,
        keep: flags.keep,
      }),
    );
    if (result === undefined) {
      yield* Console.log(`Nothing to back up: there are no chats in ${config.stateDir} yet.`);
      return;
    }
    yield* Console.log(`Backed up ${result.fileCount} files to ${result.path}`);
    yield* Console.log("Sign-in files, keys and tokens are not in it.");
    if (result.removed.length > 0) {
      yield* Console.log(`Removed ${result.removed.length} older backup(s).`);
    }
    if (result.skipped.length > 0) {
      yield* Console.log(
        [
          "Not backed up, because they are links or two names differ only in case:",
          ...result.skipped,
        ].join("\n  "),
      );
    }
    if (result.cleanupError !== undefined) {
      yield* Console.error(
        `The backup is complete, but older backups were not removed: ${result.cleanupError}`,
      );
    }
    const unsure = unsureBackup(result);
    if (unsure !== undefined) return yield* unsure;
  },
  Effect.tapError((error) => Console.error(`Backup failed: ${error.message}`)),
);

const runRestore = Effect.fn("cli.restore")(
  function* (flags: {
    readonly backup: string;
    readonly into: Option.Option<string>;
    readonly check: boolean;
  }) {
    const path = yield* Path.Path;
    const userHome = yield* HostProcess.HomeDirectory;
    if (flags.check) {
      const backupPath = path.resolve(expandHomePath(flags.backup, userHome));
      const checked = yield* attempt(() => Backup.verifyBackup(backupPath, packageJson.version));
      yield* Console.log(
        `The backup is sound: ${checked.files.length} files, made ${checked.createdAt}. Nothing was restored.`,
      );
      return;
    }
    if (Option.isNone(flags.into)) {
      return yield* new BackupCommandError({
        message: "Name a new or empty folder with --into, or use --check to only check the backup.",
      });
    }
    const target = path.resolve(expandHomePath(flags.into.value, userHome));
    const manifest = yield* attempt(() =>
      Backup.restoreBackup({
        backupPath: expandHomePath(flags.backup, userHome),
        targetDirectory: target,
        appVersion: packageJson.version,
      }),
    );
    if (manifest.syncError !== undefined) {
      yield* Console.error(
        `The restore is in place, but may not survive a power cut: ${manifest.syncError}`,
      );
    }
    yield* Console.log(
      [
        `Restored ${manifest.files.length} files into ${target}`,
        `Start the server with: meshrouter --base-dir "${target}"`,
        "",
        "Not restored:",
        "- Sign-ins, API keys, tokens and server secrets. Sign in again.",
        "- Settings. Add your accounts and providers again.",
        "- Paired devices and webhook addresses. Pair and copy them again.",
        "- Project folders, worktrees and checkpoints. Put projects back at the same paths.",
        `- Claude and Codex account folders. Their chat files are in ${path.join(target, "accounts")};`,
        "  copy them into your account folders, without replacing files, to continue those chats.",
        `Accounts in the backup: ${manifest.accounts.map((account) => account.id).join(", ")}`,
      ].join("\n"),
    );
  },
  Effect.tapError((error) => Console.error(`Restore failed: ${error.message}`)),
);

export const backupCommand = Command.make("backup", {
  baseDir: baseDirFlag,
  out: Flag.String("out").pipe(
    Flag.withDescription("Folder to keep backups in. Defaults to backups in the data directory."),
    Flag.optional,
  ),
  keep: Flag.Int("keep").pipe(
    Flag.withDescription("How many backups to keep, counting the new one."),
    Flag.withDefault(Backup.DEFAULT_KEEP),
  ),
}).pipe(
  Command.withDescription(
    "Back up this computer's chats, while the server runs or not. Sign-ins and keys are left out.",
  ),
  Command.withHandler((flags) => runBackup(flags)),
);

export const restoreCommand = Command.make("restore", {
  backup: Argument.String("backup").pipe(Argument.withDescription("The backup folder.")),
  into: Flag.String("into").pipe(
    Flag.withDescription("A new or empty folder to restore into."),
    Flag.optional,
  ),
  check: Flag.Boolean("check").pipe(
    Flag.withDescription("Only check that the backup is whole. Restores nothing."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Check a backup and restore it into a new or empty folder."),
  Command.withHandler((flags) => runRestore(flags)),
);
