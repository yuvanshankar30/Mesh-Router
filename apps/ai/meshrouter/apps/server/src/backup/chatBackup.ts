// oxlint-disable effecttsgo/node-builtin-import -- backup and restore need lstat, statfs, fsync and exclusive copies.
/**
 * Backup and restore of one computer's chats.
 *
 * A backup is a folder: a manifest, the database, attachments, keyboard shortcuts, themes, and the
 * chat files of Claude, Codex and Pi's API accounts. What goes in is an allow-list (`isAllowedBackupPath`), applied
 * both when writing and when restoring, so sign-in files and keys beside the chats are never copied.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";

import { compareSemverVersions } from "@meshrouter/shared/semver";
import * as Schema from "effect/Schema";

import { parseAttachmentUuid } from "../attachmentStore.ts";
import { missingDatabaseError, recordedMigrations } from "../persistence/databaseMigrationHead.ts";
import { BUILD_MIGRATION_HEAD } from "../persistence/Migrations.ts";
import { rawAsset } from "../rawAsset.ts";

export class BackupError extends Schema.TaggedError<BackupError>()("BackupError", {
  message: Schema.String,
}) {}
const backupError = (message: string) => new BackupError({ message });

export const DEFAULT_KEEP = 5;
const BACKUP_KIND = "meshrouter-backup";
const BACKUP_FORMAT = 1;
const MANIFEST = "manifest.json";
// In the data folder: who may write now, which folders this command made, and the unscrubbed copy.
const LOCK = "backup-lock.sqlite";
const LEDGER = "backup-folders.json";
const SCRATCH = "backup-scratch";
const SPACE_MARGIN_BYTES = 64 * 1024 * 1024;
const COPY_ATTEMPTS = 3;
const MAX_LAST_LINE_BYTES = 16 * 1024 * 1024;
const DATABASE_NAMES = ["statev2.sqlite", "state.sqlite"];
// Settings stay out: they can hold keys. These two can't.
const KEYBINDINGS = "keybindings.json";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

export type ChatHomeKind = "claude" | "codex" | "api";

/** One folder that Claude or Codex keeps chats in. */
export interface ChatHome {
  readonly kind: ChatHomeKind;
  readonly id: string;
  readonly path: string;
}

export interface BackupFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

export interface BackupManifest {
  readonly kind: typeof BACKUP_KIND;
  readonly format: number;
  readonly id: string;
  readonly createdAt: string;
  readonly appVersion: string;
  readonly migrationHead: number;
  /** Null when this computer had chats only in Claude or Codex folders. */
  readonly database: string | null;
  readonly accounts: ReadonlyArray<{ readonly id: string; readonly driver: string }>;
  readonly homes: ReadonlyArray<{ readonly kind: ChatHomeKind; readonly id: string }>;
  readonly files: ReadonlyArray<BackupFile>;
}

// Also refuses names that Windows would turn into another file or a device.
const isSafeSegment = (segment: string) =>
  segment !== "" &&
  !/[\\/:*?"<>|]/.test(segment) &&
  [...segment].every((character) => character.charCodeAt(0) >= 32) &&
  !/[. ]$/.test(segment) &&
  !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(segment);

function isClaudeChatFile(segments: ReadonlyArray<string>): boolean {
  if (segments[0] !== "projects" || segments.length < 3) return false;
  const name = segments[segments.length - 1]!;
  if (name.endsWith(".jsonl") || name.endsWith(".meta.json")) return true;
  return segments.slice(2, -1).includes("tool-results") && /\.(txt|json)$/.test(name);
}

function isCodexChatFile(segments: ReadonlyArray<string>): boolean {
  if (segments.length === 1) return segments[0] === "session_index.jsonl";
  if (segments[0] !== "sessions" && segments[0] !== "archived_sessions") return false;
  return /^rollout-.*\.jsonl(\.zst)?$/.test(segments[segments.length - 1]!);
}

/** An API account's Pi has its own folder. Before it did, its chats were beside Codex's. */
function isPiChatFile(segments: ReadonlyArray<string>): boolean {
  const inside = segments[0] === "pi" ? segments.slice(1) : segments;
  return (
    inside.length === 3 &&
    inside[0] === "sessions" &&
    /^--.*--$/.test(inside[1]!) &&
    inside[2]!.endsWith(".jsonl")
  );
}

/** The only files a backup may hold. Anything else is neither written nor restored. */
export function isAllowedBackupPath(relativePath: string): boolean {
  const [top, ...rest] = relativePath.split("/");
  if (rest.length === 0 || !rest.every(isSafeSegment)) return false;
  switch (top) {
    case "database":
      return rest.length === 1 && DATABASE_NAMES.includes(rest[0]!);
    case "attachments":
      return rest.length === 1;
    case "app":
      return (
        rest.join("/") === KEYBINDINGS ||
        (rest.length === 2 && rest[0] === "themes" && rest[1]!.endsWith(".json"))
      );
    case "claude":
      return isClaudeChatFile(rest.slice(1));
    case "codex":
      return isCodexChatFile(rest.slice(1));
    case "api":
      return (
        isClaudeChatFile(rest.slice(1)) ||
        isCodexChatFile(rest.slice(1)) ||
        isPiChatFile(rest.slice(1))
      );
    default:
      return false;
  }
}

const errorCode = (error: unknown) =>
  error instanceof Error && "code" in error ? String(error.code) : undefined;

async function lstatIfPresent(path: string) {
  try {
    return await NodeFSP.lstat(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return undefined;
    throw error;
  }
}

/** Every file and link under `root`, as "/"-joined paths. Links are never followed. */
async function listEntries(
  root: string,
  prefix: ReadonlyArray<string> = [],
  found: Array<{ path: string; link: boolean }> = [],
) {
  let entries: NodeFS.Dirent[];
  try {
    entries = await NodeFSP.readdir(NodePath.join(root, ...prefix), { withFileTypes: true });
  } catch (error) {
    // Only a missing root means "nothing here". A folder that vanishes later is a changed tree.
    if (errorCode(error) === "ENOENT" && prefix.length === 0) return found;
    throw error;
  }
  for (const entry of entries) {
    const segments = [...prefix, entry.name];
    if (entry.isDirectory()) await listEntries(root, segments, found);
    else if (entry.isFile() || entry.isSymbolicLink()) {
      found.push({ path: segments.join("/"), link: entry.isSymbolicLink() });
    }
  }
  return found;
}

async function sha256(path: string): Promise<string> {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function syncFile(path: string): Promise<void> {
  const handle = await NodeFSP.open(path, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDirectory(path: string): Promise<void> {
  let handle;
  try {
    handle = await NodeFSP.open(path, "r");
    await handle.sync();
  } catch (error) {
    // Windows cannot sync a folder.
    if (!["EISDIR", "EPERM", "EINVAL", "EACCES"].includes(errorCode(error) ?? "")) throw error;
  } finally {
    await handle?.close();
  }
}

/** Syncs every folder holding one of `paths`, deepest first, then `root`. */
async function syncDirectories(root: string, paths: ReadonlyArray<string>) {
  const directories = new Set<string>();
  for (const path of paths) {
    const segments = path.split("/").slice(0, -1);
    while (segments.length > 0) {
      directories.add(segments.join("/"));
      segments.pop();
    }
  }
  for (const directory of [...directories].sort().reverse()) {
    await syncDirectory(NodePath.join(root, directory));
  }
  await syncDirectory(root);
}

/** Creates the folders down to `segments`, each readable by the owner only. */
async function makePrivateDirectories(root: string, segments: ReadonlyArray<string>) {
  let current = root;
  for (const segment of segments) {
    current = NodePath.join(current, segment);
    await NodeFSP.mkdir(current, { mode: 0o700 }).catch((error: unknown) => {
      if (errorCode(error) !== "EEXIST") throw error;
    });
  }
}

/**
 * Copies one ordinary file without following a link or replacing another file. Returns undefined,
 * writing nothing, for a link or a file with a second name, which could be a sign-in file.
 */
async function copyPrivate(
  source: string,
  root: string,
  relativePath: string,
  allowHardLinks = false,
): Promise<BackupFile | undefined> {
  let input: NodeFSP.FileHandle;
  try {
    input = await NodeFSP.open(
      source,
      NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
    );
  } catch (error) {
    if (errorCode(error) === "ELOOP") return undefined;
    throw error;
  }
  try {
    const stats = await input.stat();
    if (!stats.isFile() || (!allowHardLinks && stats.nlink > 1)) return undefined;
    const segments = relativePath.split("/");
    await makePrivateDirectories(root, segments.slice(0, -1));
    const output = await NodeFSP.open(NodePath.join(root, ...segments), "wx", 0o600);
    try {
      const hash = NodeCrypto.createHash("sha256");
      const buffer = Buffer.alloc(1024 * 1024);
      let size = 0;
      for (;;) {
        const { bytesRead } = await input.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) break;
        const chunk = buffer.subarray(0, bytesRead);
        hash.update(chunk);
        await output.writeFile(chunk);
        size += bytesRead;
      }
      await output.sync();
      return { path: relativePath, size, sha256: hash.digest("hex") };
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
}

// A chat being written can be copied halfway through its last line, which would break a resume.
async function dropHalfWrittenLine(path: string): Promise<boolean> {
  const handle = await NodeFSP.open(path, "r+");
  try {
    const { size } = await handle.stat();
    const chunk = Buffer.alloc(64 * 1024);
    // Read backwards to the last newline, so only the last line is ever held.
    let end = 0;
    for (let stop = size; stop > 0 && end === 0; stop -= chunk.length) {
      const start = Math.max(0, stop - chunk.length);
      await handle.read(chunk, 0, stop - start, start);
      const newline = chunk.subarray(0, stop - start).lastIndexOf(0x0a);
      if (newline >= 0) end = start + newline + 1;
    }
    // Too long to read whole, so it is kept as it is rather than guessed about.
    if (end === size || size - end > MAX_LAST_LINE_BYTES) return false;
    const last = Buffer.alloc(size - end);
    await handle.read(last, 0, last.length, end);
    try {
      JSON.parse(last.toString("utf8"));
      return false;
    } catch {
      await handle.truncate(end);
      await handle.sync();
      return true;
    }
  } finally {
    await handle.close();
  }
}

/** Copies the database with VACUUM INTO, which is safe while the server writes to it. */
function snapshotDatabase(sourcePath: string, snapshotPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new NodeWorkerThreads.Worker(rawAsset("persistence/snapshot.raw.cjs"), {
      eval: true,
      workerData: { sourcePath, snapshotPath },
    });
    worker.once("error", reject);
    worker.once("exit", (code) =>
      code === 0 ? resolve() : reject(backupError("Could not copy the database.")),
    );
  });
}

// Workflows keep a webhook's whole request as their input and in the engine's journal, and any part
// of it can be a credential. It is emptied, but the rows stay, or a restored server would run the
// work again. Other stored headers lose their values.
function withoutWebhookRequests(value: unknown): unknown {
  if (typeof value === "string") {
    if (!value.includes("headers") || !/^\s*[[{]/.test(value)) return value;
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return value;
    }
    const cleaned = JSON.stringify(withoutWebhookRequests(parsed));
    return cleaned === JSON.stringify(parsed) ? value : cleaned;
  }
  if (Array.isArray(value)) return value.map(withoutWebhookRequests);
  if (value === null || typeof value !== "object") return value;
  const isHeaders = (entry: unknown): entry is object =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry);
  const request = value as Record<string, unknown>;
  if (
    typeof request.method === "string" &&
    typeof request.query === "string" &&
    typeof request.body === "string" &&
    isHeaders(request.headers)
  ) {
    return { ...request, headers: {}, query: "", body: "" };
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === "headers" && isHeaders(entry)
        ? Object.fromEntries(Object.keys(entry).map((name) => [name, "[removed]"]))
        : withoutWebhookRequests(entry),
    ]),
  );
}

const textColumns = (database: NodeSqlite.DatabaseSync) =>
  database
    .prepare(
      `SELECT m.name AS "table", c.name AS "column" FROM sqlite_schema m, pragma_table_info(m.name) c
       WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite!_%' ESCAPE '!' AND upper(c.type) LIKE '%TEXT%'`,
    )
    .all()
    .map((row) => ({ table: String(row.table), column: String(row.column) }));

// Sign-in records, webhook secrets and received requests live in the database too.
// Secrets still needed for a row to load are replaced by random values that open nothing.
function removeSecretsFromDatabase(path: string): void {
  const database = new NodeSqlite.DatabaseSync(path);
  try {
    // One plain file, with no -wal beside it to fall out of the backup.
    database.exec("PRAGMA journal_mode = DELETE");
    database.exec("PRAGMA secure_delete = ON");
    const columns = (table: string) =>
      new Set(
        database
          .prepare("SELECT name FROM pragma_table_info(?)")
          .all(table)
          .map((row) => String(row.name)),
      );
    for (const table of [
      "auth_pairing_links",
      "auth_sessions",
      "auth_connect_devices",
      "scheduled_task_webhook_deliveries",
      "scheduled_task_webhook_pending",
      "scheduled_task_webhook_relay_deliveries",
    ]) {
      if (columns(table).size > 0) database.exec(`DELETE FROM ${table}`);
    }
    for (const [table, column] of [
      ["scheduled_tasks", "webhook_token"],
      ["scheduled_tasks", "webhook_secret"],
      ["workflow_hooks", "token"],
      ["workflow_waits", "token"],
    ] as const) {
      if (!columns(table).has(column)) continue;
      database.exec(
        `UPDATE ${table} SET ${column} = lower(hex(randomblob(32))) WHERE ${column} IS NOT NULL`,
      );
    }
    database.function("without_requests", (value) => String(withoutWebhookRequests(value)));
    for (const { table, column } of textColumns(database)) {
      if (!/^(workflow|cluster)_/.test(table)) continue;
      database.exec(
        `UPDATE "${table}" SET "${column}" = without_requests("${column}")
         WHERE instr("${column}", 'headers') > 0`,
      );
    }
    // Rewrites the file, so deleted values do not linger in free pages.
    database.exec("VACUUM");
  } finally {
    database.close();
  }
}

/** The ids in the database, which name the attachments the chats refer to. */
function referencedIds(path: string): Set<string> {
  const database = new NodeSqlite.DatabaseSync(path, { readOnly: true });
  try {
    const ids = new Set<string>();
    for (const { table, column } of textColumns(database)) {
      for (const row of database.prepare(`SELECT "${column}" AS value FROM "${table}"`).iterate()) {
        if (typeof row.value !== "string") continue;
        for (const match of row.value.matchAll(UUID)) ids.add(match[0]);
      }
    }
    return ids;
  } finally {
    database.close();
  }
}

// An attachment is `<id>.<ext>`, with text taken from it beside it as `<id>-v<n>.txt`.
function isReferencedAttachment(name: string, ids: ReadonlySet<string>): boolean {
  const stem = name.split(".")[0]!;
  const uuid = parseAttachmentUuid(stem) ?? parseAttachmentUuid(stem.replace(/-v\d+$/, ""));
  return uuid !== null && ids.has(uuid);
}

async function freeBytesAt(path: string): Promise<number> {
  const stats = await NodeFSP.statfs(path);
  return stats.bavail * stats.bsize;
}

/** One backup of a data folder at a time. The lock goes with the process, however it ends. */
function lockStateDirectory(stateDir: string): () => void {
  const database = new NodeSqlite.DatabaseSync(NodePath.join(stateDir, LOCK));
  try {
    database.exec("BEGIN EXCLUSIVE");
  } catch {
    database.close();
    throw backupError("Another backup of this computer is running. Try again when it has ended.");
  }
  return () => database.close();
}

/**
 * Refuses a folder that another person could swap for their own: it, and every folder above it,
 * must be writable only by this user or root. A sticky folder such as /tmp protects what is in it.
 * Windows has no such mode bits, so nothing is checked there.
 */
async function refuseSharedFolders(directory: string) {
  const user = process.getuid?.();
  if (user === undefined) return;
  for (let current = directory; ; current = NodePath.dirname(current)) {
    const { mode, uid } = await NodeFSP.stat(current);
    if (((mode & 0o022) !== 0 && (mode & 0o1000) === 0) || (uid !== user && uid !== 0)) {
      throw backupError(
        `Other people can change ${current}, so ${directory} is not safe to write to. Choose a folder that only you can change.`,
      );
    }
    if (NodePath.dirname(current) === current) return;
  }
}

/** A folder this command made. The list lives in the data folder, so no copy can add to it. */
interface OwnFolder {
  readonly path: string;
  readonly id: string;
  /** Half-made or half-deleted, so it is safe to delete. */
  readonly partial: boolean;
  /** Which folder it is, not only where: another one at the same path is not ours. */
  readonly identity: string | undefined;
}

async function folderIdentity(path: string): Promise<string | undefined> {
  try {
    const stats = await NodeFSP.lstat(path, { bigint: true });
    return stats.isDirectory() ? `${stats.dev}:${stats.ino}` : undefined;
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return undefined;
    throw error;
  }
}

const isStillOurs = async (folder: OwnFolder) =>
  folder.identity !== undefined && (await folderIdentity(folder.path)) === folder.identity;

async function removeOwnFolder(folder: OwnFolder) {
  if (await isStillOurs(folder)) await NodeFSP.rm(folder.path, { recursive: true, force: true });
}

async function readLedger(stateDir: string): Promise<OwnFolder[]> {
  try {
    const entries: unknown = JSON.parse(
      await NodeFSP.readFile(NodePath.join(stateDir, LEDGER), "utf8"),
    );
    return Array.isArray(entries) ? (entries as OwnFolder[]) : [];
  } catch (error) {
    // Forgetting a folder only means it is kept.
    if (errorCode(error) === "ENOENT" || error instanceof SyntaxError) return [];
    throw error;
  }
}

async function writeLedger(stateDir: string, entries: ReadonlyArray<OwnFolder>) {
  const path = NodePath.join(stateDir, LEDGER);
  await NodeFSP.writeFile(`${path}.tmp`, JSON.stringify(entries), { mode: 0o600 });
  await syncFile(`${path}.tmp`);
  await NodeFSP.rename(`${path}.tmp`, path);
}

async function readManifest(backupPath: string): Promise<BackupManifest> {
  const manifestPath = NodePath.join(backupPath, MANIFEST);
  if (!(await lstatIfPresent(manifestPath))?.isFile()) {
    throw backupError(`${backupPath} is not a complete backup: it has no ${MANIFEST}.`);
  }
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(await NodeFSP.readFile(manifestPath, "utf8")) as BackupManifest;
  } catch {
    throw backupError(`The ${MANIFEST} in ${backupPath} is damaged.`);
  }
  if (
    manifest?.kind !== BACKUP_KIND ||
    typeof manifest.appVersion !== "string" ||
    typeof manifest.migrationHead !== "number" ||
    !Array.isArray(manifest.accounts) ||
    !Array.isArray(manifest.homes) ||
    !Array.isArray(manifest.files)
  ) {
    throw backupError(`${backupPath} is not a MeshRouter backup.`);
  }
  return manifest;
}

/** Removes this data folder's older backups in `directory`, keeping `keep` including `current`. */
async function trimBackups(stateDir: string, directory: string, current: string, keep: number) {
  let ledger = await readLedger(stateDir);
  const older: OwnFolder[] = [];
  for (const entry of ledger) {
    if (entry.partial || entry.path === current) continue;
    if (NodePath.dirname(entry.path) !== directory) continue;
    if (!(await isStillOurs(entry))) continue;
    const manifest = await readManifest(entry.path).catch(() => undefined);
    if (manifest?.id === entry.id) older.push(entry);
  }
  older.sort((left, right) => left.path.localeCompare(right.path));
  const removed: string[] = [];
  for (const entry of older.slice(0, Math.max(0, older.length - (keep - 1)))) {
    // Renamed first, so a backup that is only partly deleted never looks whole.
    const doomed = NodePath.join(directory, `.partial-${entry.id}`);
    const moved = { ...entry, path: doomed, partial: true };
    ledger.push(moved);
    await writeLedger(stateDir, ledger);
    await NodeFSP.rename(entry.path, doomed);
    await removeOwnFolder(moved);
    ledger = ledger.filter((other) => other.id !== entry.id);
    await writeLedger(stateDir, ledger);
    removed.push(NodePath.basename(entry.path));
  }
  return removed;
}

export interface CreateBackupOptions {
  readonly stateDir: string;
  readonly outputDirectory: string;
  readonly homes: ReadonlyArray<ChatHome>;
  readonly accounts: BackupManifest["accounts"];
  readonly appVersion: string;
  readonly now: Date;
  readonly keep?: number;
  /** Tests stand in for a full disk, and for chats changing while they are copied. */
  readonly freeBytes?: (path: string) => Promise<number>;
  readonly afterSnapshot?: (snapshotPath: string) => void | Promise<void>;
  readonly beforeCopy?: (sourcePath: string) => void | Promise<void>;
  readonly syncPublished?: (directory: string) => Promise<void>;
}

export interface CreateBackupResult {
  /** The backup is in place, but may not survive a power cut. */
  readonly syncError?: string;
  readonly path: string;
  readonly fileCount: number;
  readonly removed: ReadonlyArray<string>;
  /** Links, and names that differ only in case, which are not copied. */
  readonly skipped: ReadonlyArray<string>;
  /** The backup is good, but older ones could not be removed. */
  readonly cleanupError?: string;
}

interface Source {
  readonly path: string;
  readonly from: string;
}

/** Lists what to copy. A chat folder that leads outside every account folder is refused. */
async function listSources(options: CreateBackupOptions) {
  const sources: Source[] = [];
  const skipped: string[] = [];
  const approved: string[] = [];
  for (const home of options.homes) {
    const real = await NodeFSP.realpath(home.path).catch(() => undefined);
    if (real !== undefined) approved.push(real);
  }
  const addTree = async (prefix: string, root: string, allowed: ReadonlyArray<string>) => {
    if (!(await lstatIfPresent(root))) return;
    const real = await NodeFSP.realpath(root);
    if (!allowed.some((folder) => real === folder || real.startsWith(folder + NodePath.sep))) {
      throw backupError(
        `${root} is a link that leads outside your account folders, so it cannot be backed up.`,
      );
    }
    for (const entry of await listEntries(real)) {
      const path = `${prefix}/${entry.path}`;
      if (entry.link) skipped.push(NodePath.join(root, entry.path));
      else if (isAllowedBackupPath(path)) {
        sources.push({ path, from: NodePath.join(real, entry.path) });
      }
    }
  };

  const stateReal = await NodeFSP.realpath(options.stateDir).catch(() => undefined);
  if (stateReal !== undefined) {
    await addTree("attachments", NodePath.join(options.stateDir, "attachments"), [stateReal]);
    await addTree("app/themes", NodePath.join(options.stateDir, "themes"), [stateReal]);
    const keybindings = NodePath.join(options.stateDir, KEYBINDINGS);
    const stats = await lstatIfPresent(keybindings);
    if (stats?.isSymbolicLink()) skipped.push(keybindings);
    else if (stats?.isFile()) sources.push({ path: `app/${KEYBINDINGS}`, from: keybindings });
  }
  for (const home of options.homes) {
    const roots =
      home.kind === "claude" ? ["projects"] : ["sessions", "archived_sessions", "projects"];
    // An API account's Pi has a folder of its own.
    if (home.kind === "api") roots.push("pi/sessions");
    for (const root of roots) {
      await addTree(`${home.kind}/${home.id}/${root}`, NodePath.join(home.path, root), approved);
    }
    const index = NodePath.join(home.path, "session_index.jsonl");
    const stats = home.kind === "claude" ? undefined : await lstatIfPresent(index);
    if (stats?.isSymbolicLink()) skipped.push(index);
    else if (stats?.isFile()) {
      sources.push({ path: `${home.kind}/${home.id}/session_index.jsonl`, from: index });
    }
  }
  return { sources, skipped };
}

/** Fills `partialPath` with one consistent set of files. Returns undefined if one went missing. */
async function copyChats(
  options: CreateBackupOptions,
  databaseName: string | undefined,
  partialPath: string,
  /** Records an empty folder as ours and returns how to delete it. */
  own: (path: string) => Promise<() => Promise<void>>,
) {
  const files: BackupFile[] = [];
  let migrationHead = 0;
  let ids = new Set<string>();
  // Listed before the database is copied, so one deleted after that copy cannot go unnoticed.
  const attachments = NodePath.join(options.stateDir, "attachments");
  const attachedBefore = (await listEntries(attachments)).filter((entry) => !entry.link);

  // The database goes first: chat files only grow, so they are never older than it.
  if (databaseName !== undefined) {
    // Copied and scrubbed inside the data folder, so secrets never reach the backup folder.
    const scratch = await NodeFSP.mkdtemp(NodePath.join(options.stateDir, `${SCRATCH}-`));
    const discard = await own(scratch);
    try {
      const snapshot = NodePath.join(scratch, databaseName);
      await snapshotDatabase(NodePath.join(options.stateDir, databaseName), snapshot);
      await NodeFSP.chmod(snapshot, 0o600);
      await options.afterSnapshot?.(snapshot);
      removeSecretsFromDatabase(snapshot);
      const migrations = recordedMigrations(snapshot);
      if (migrations === null || "message" in migrations) {
        throw backupError("The copied database cannot be read.");
      }
      for (const migration of migrations) migrationHead = Math.max(migrationHead, migration.id);
      ids = referencedIds(snapshot);
      const copied = await copyPrivate(snapshot, partialPath, `database/${databaseName}`);
      files.push(copied!);
    } finally {
      await discard();
    }
  }

  const { sources, skipped } = await listSources(options);
  const names = new Set<string>();
  for (const source of sources) {
    const [top, name] = source.path.split("/");
    if (top === "attachments" && !isReferencedAttachment(name!, ids)) continue;
    // Windows and macOS would restore two such names onto one file.
    if (names.has(source.path.toLowerCase())) {
      skipped.push(source.from);
      continue;
    }
    names.add(source.path.toLowerCase());
    await options.beforeCopy?.(source.from);
    let copied = await copyPrivate(source.from, partialPath, source.path);
    if (copied === undefined) {
      skipped.push(source.from);
      continue;
    }
    if (source.path.endsWith(".jsonl") && top !== "attachments") {
      const copy = NodePath.join(partialPath, ...source.path.split("/"));
      if (await dropHalfWrittenLine(copy)) {
        const { size } = await NodeFSP.stat(copy);
        copied = { path: source.path, size, sha256: await sha256(copy) };
      }
    }
    files.push(copied);
  }
  const copiedPaths = new Set(files.map((file) => file.path));
  for (const { path } of attachedBefore) {
    if (copiedPaths.has(`attachments/${path}`) || !isReferencedAttachment(path, ids)) continue;
    if (!(await lstatIfPresent(NodePath.join(attachments, path)))) return undefined;
  }
  return { files, migrationHead, skipped };
}

async function checkFreeSpace(
  options: CreateBackupOptions,
  databaseName: string | undefined,
  outputDirectory: string,
) {
  let database = 0;
  if (databaseName !== undefined) {
    const path = NodePath.join(options.stateDir, databaseName);
    // A linked database is sized at its target, where its log is too.
    const real = await NodeFSP.realpath(path).catch(() => path);
    for (const file of [real, `${real}-wal`]) {
      database += (await NodeFSP.stat(file).catch(() => undefined))?.size ?? 0;
    }
  }
  let output = database;
  for (const source of (await listSources(options)).sources) {
    output += (await lstatIfPresent(source.from))?.size ?? 0;
  }
  // The scrubbed copy is made in the data folder, and rewriting it needs as much again.
  const scratch = 2 * database;
  const sameDisk =
    (await NodeFSP.stat(options.stateDir)).dev === (await NodeFSP.stat(outputDirectory)).dev;
  for (const [directory, bytes] of [
    [outputDirectory, sameDisk ? output + scratch : output],
    [options.stateDir, sameDisk ? 0 : scratch],
  ] as const) {
    if (bytes === 0) continue;
    const needed = bytes + SPACE_MARGIN_BYTES;
    const free = await (options.freeBytes ?? freeBytesAt)(directory);
    if (free < needed) {
      throw backupError(
        `Not enough free disk space in ${directory}: about ${Math.ceil(needed / 1e6)} MB needed, ${Math.floor(free / 1e6)} MB free.`,
      );
    }
  }
}

/** Returns undefined when this computer has no chats to back up yet. */
export async function createBackup(
  options: CreateBackupOptions,
): Promise<CreateBackupResult | undefined> {
  const keep = options.keep ?? DEFAULT_KEEP;
  if (!Number.isInteger(keep) || keep < 1) throw backupError("Keep at least 1 backup.");

  let databaseName: string | undefined;
  for (const name of DATABASE_NAMES) {
    const path = NodePath.join(options.stateDir, name);
    if (await lstatIfPresent(path)) {
      databaseName = name;
      break;
    }
    const missing = missingDatabaseError(path);
    if (missing) throw backupError(missing.message);
  }
  if (
    databaseName === undefined &&
    (await listSources(options)).sources.every((source) => source.path.startsWith("app/"))
  ) {
    return undefined;
  }

  await NodeFSP.mkdir(options.stateDir, { recursive: true, mode: 0o700 });
  await NodeFSP.mkdir(options.outputDirectory, { recursive: true, mode: 0o700 });
  const outputDirectory = await NodeFSP.realpath(options.outputDirectory);
  await refuseSharedFolders(outputDirectory);
  const unlock = lockStateDirectory(options.stateDir);
  try {
    // What an interrupted run left. Holding the lock, nothing else is using it.
    let ledger = await readLedger(options.stateDir);
    for (const entry of ledger) {
      if (entry.partial) await removeOwnFolder(entry);
    }
    ledger = ledger.filter((entry) => !entry.partial);

    await checkFreeSpace(options, databaseName, outputDirectory);

    const name = `${BACKUP_KIND}-${options.now.toISOString().replace(/[-:.]/g, "")}`;
    const finalPath = NodePath.join(outputDirectory, name);
    if (await lstatIfPresent(finalPath)) throw backupError(`${finalPath} already exists.`);
    const id = NodeCrypto.randomUUID();
    const partialPath = NodePath.join(outputDirectory, `.partial-${id}`);
    // Recorded once made, with which folder it is, and only that folder is ever deleted.
    const made: OwnFolder[] = [];
    const record = () => writeLedger(options.stateDir, [...ledger, ...made]);
    const own = async (path: string) => {
      const folder = { path, id, partial: true, identity: await folderIdentity(path) };
      made.push(folder);
      await record();
      return async () => {
        await removeOwnFolder(folder);
        made.splice(made.indexOf(folder), 1);
        await record();
      };
    };

    let copied: NonNullable<Awaited<ReturnType<typeof copyChats>>>;
    let discard: (() => Promise<void>) | undefined;
    try {
      for (let attempt = 1; ; attempt += 1) {
        await NodeFSP.mkdir(partialPath, { mode: 0o700 });
        discard = await own(partialPath);
        try {
          const result = await copyChats(options, databaseName, partialPath, own);
          if (result !== undefined) {
            copied = result;
            break;
          }
        } catch (error) {
          if (errorCode(error) !== "ENOENT") throw error;
        }
        // A chat was moved or deleted while being copied. Start over rather than leave it out.
        if (attempt === COPY_ATTEMPTS) {
          throw backupError("Chats kept changing while being copied. Try again.");
        }
        await discard();
      }
      const manifest: BackupManifest = {
        kind: BACKUP_KIND,
        format: BACKUP_FORMAT,
        id,
        createdAt: options.now.toISOString(),
        appVersion: options.appVersion,
        migrationHead: copied.migrationHead,
        database: databaseName ?? null,
        accounts: options.accounts,
        homes: options.homes.map(({ kind, id }) => ({ kind, id })),
        files: copied.files,
      };
      const manifestPath = NodePath.join(partialPath, MANIFEST);
      await NodeFSP.writeFile(manifestPath, JSON.stringify(manifest, null, 2), {
        mode: 0o600,
        flag: "wx",
      });
      await syncFile(manifestPath);
      await syncDirectories(
        partialPath,
        copied.files.map((file) => file.path),
      );
      // Listed as ours before it gets its name, which keeps which folder it is.
      ledger.push({
        path: finalPath,
        id,
        partial: false,
        identity: await folderIdentity(partialPath),
      });
      await record();
      await NodeFSP.rename(partialPath, finalPath);
    } catch (error) {
      await discard?.();
      throw error;
    }

    // Published from here on: what fails now is reported, never as "no backup".
    const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
    const result = { path: finalPath, fileCount: copied.files.length, skipped: copied.skipped };
    const syncError = await (options.syncPublished ?? syncDirectory)(outputDirectory).then(
      () => ({}),
      (error: unknown) => ({ syncError: message(error) }),
    );
    try {
      await writeLedger(options.stateDir, ledger);
      // An unsure backup replaces nothing.
      const removed =
        "syncError" in syncError
          ? []
          : await trimBackups(options.stateDir, outputDirectory, finalPath, keep);
      return { ...result, ...syncError, removed };
    } catch (error) {
      return { ...result, ...syncError, removed: [], cleanupError: message(error) };
    }
  } finally {
    unlock();
  }
}

/** Throws unless the folder holds exactly what its manifest lists, and this server can use it. */
async function inspectBackup(backupPath: string, appVersion: string): Promise<BackupManifest> {
  const manifest = await readManifest(backupPath);
  if (
    manifest.format !== BACKUP_FORMAT ||
    manifest.migrationHead > BUILD_MIGRATION_HEAD ||
    compareSemverVersions(manifest.appVersion, appVersion) > 0
  ) {
    throw backupError(
      `This backup was made by a newer version (${manifest.appVersion}). Update MeshRouter, then restore.`,
    );
  }
  const listed = new Set<string>();
  const names = new Set<string>();
  const databases: string[] = [];
  for (const file of manifest.files) {
    if (typeof file?.path !== "string" || !isAllowedBackupPath(file.path)) {
      throw backupError(`The backup lists a file that does not belong in it: ${file?.path}`);
    }
    if (names.has(file.path.toLowerCase())) {
      throw backupError(`The backup lists one file twice: ${file.path}`);
    }
    names.add(file.path.toLowerCase());
    listed.add(file.path);
    if (file.path.startsWith("database/")) databases.push(file.path);
  }
  const expected = manifest.database === null ? [] : [`database/${manifest.database}`];
  if (databases.join() !== expected.join()) {
    throw backupError("The backup is damaged: it does not hold exactly its one database.");
  }

  const present = new Set<string>();
  for (const entry of await listEntries(backupPath)) {
    // Finder adds .DS_Store to any folder someone looks into. It is not restored.
    if ((entry.path === MANIFEST || entry.path.endsWith(".DS_Store")) && !entry.link) continue;
    if (entry.link || !listed.has(entry.path)) {
      throw backupError(`The backup holds a file that does not belong in it: ${entry.path}`);
    }
    present.add(entry.path);
  }
  for (const path of listed) {
    if (!present.has(path)) throw backupError(`The backup is incomplete: ${path} is missing.`);
  }
  return manifest;
}

const damaged = (path: string) => backupError(`The backup is damaged: ${path} has changed.`);

function checkDatabase(path: string): void {
  const migrations = recordedMigrations(path);
  if (migrations === null || "message" in migrations) {
    throw backupError("The backup database cannot be read.");
  }
  if (migrations.some((migration) => migration.id > BUILD_MIGRATION_HEAD)) {
    throw backupError("The backup database is from a newer version. Update MeshRouter first.");
  }
  // Its checksum only says that the copy did not change, not that the database was sound.
  let sound = false;
  try {
    const database = new NodeSqlite.DatabaseSync(path, { readOnly: true });
    try {
      sound = database.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok";
    } finally {
      database.close();
    }
  } catch {
    // Reported below.
  }
  if (!sound) throw backupError("The backup database is damaged.");
}

/** Throws unless every listed file is present, unchanged and allowed, and nothing else is there. */
export async function verifyBackup(
  backupPath: string,
  appVersion: string,
): Promise<BackupManifest> {
  const manifest = await inspectBackup(backupPath, appVersion);
  for (const file of manifest.files) {
    const path = NodePath.join(backupPath, ...file.path.split("/"));
    if ((await NodeFSP.stat(path)).size !== file.size || (await sha256(path)) !== file.sha256) {
      throw damaged(file.path);
    }
  }
  if (manifest.database !== null) {
    checkDatabase(NodePath.join(backupPath, "database", manifest.database));
  }
  return manifest;
}

function restoredPath(relativePath: string): string {
  const [top, ...rest] = relativePath.split("/");
  switch (top) {
    case "database":
      return ["userdata", ...rest].join("/");
    case "attachments":
      return ["userdata", "attachments", ...rest].join("/");
    case "app":
      return ["userdata", ...rest].join("/");
    case "api":
      return ["userdata", "api-accounts", ...rest].join("/");
    default:
      return ["accounts", top, ...rest].join("/");
  }
}

/** Restores into a new or empty folder, which then works as a `--base-dir`. */
export async function restoreBackup(options: {
  readonly backupPath: string;
  readonly targetDirectory: string;
  readonly appVersion: string;
  /** Tests stand in for a backup changing after it was checked. */
  readonly beforeCopy?: (sourcePath: string) => void | Promise<void>;
}): Promise<BackupManifest & { readonly syncError?: string }> {
  const backupPath = NodePath.resolve(options.backupPath);
  const requested = NodePath.resolve(options.targetDirectory);
  const notEmpty = () =>
    backupError(`${requested} is not empty. Restore only into a new or empty folder.`);
  const existing = await lstatIfPresent(requested);
  if (existing && (!existing.isDirectory() || (await NodeFSP.readdir(requested)).length > 0)) {
    throw notEmpty();
  }
  const manifest = await inspectBackup(backupPath, options.appVersion);

  // Links above the folder are resolved once, so they cannot move the restore partway through.
  await NodeFSP.mkdir(NodePath.dirname(requested), { recursive: true, mode: 0o700 });
  const parent = await NodeFSP.realpath(NodePath.dirname(requested));
  const target = NodePath.join(parent, NodePath.basename(requested));
  await refuseSharedFolders(parent);
  // Built aside and published whole, so only this restore's own folder is ever removed.
  const staging = await NodeFSP.mkdtemp(NodePath.join(parent, ".meshrouter-restore-"));
  try {
    const restored: string[] = [];
    for (const file of manifest.files) {
      const source = NodePath.join(backupPath, ...file.path.split("/"));
      await options.beforeCopy?.(source);
      const path = restoredPath(file.path);
      // Hashed as it is copied: what was checked is what gets published.
      const copied = await copyPrivate(source, staging, path, true);
      if (copied?.size !== file.size || copied.sha256 !== file.sha256) throw damaged(file.path);
      restored.push(path);
    }
    if (manifest.database !== null) {
      checkDatabase(NodePath.join(staging, "userdata", manifest.database));
    }
    await syncDirectories(staging, restored);
    // Both calls fail on a folder with something in it. Windows cannot rename onto an empty one.
    try {
      await NodeFSP.rmdir(target).catch((error: unknown) => {
        if (errorCode(error) !== "ENOENT") throw error;
      });
      await NodeFSP.rename(staging, target);
    } catch (error) {
      if (await lstatIfPresent(target)) throw notEmpty();
      throw error;
    }
  } finally {
    await NodeFSP.rm(staging, { recursive: true, force: true });
  }
  try {
    await syncDirectory(parent);
  } catch (error) {
    return { ...manifest, syncError: error instanceof Error ? error.message : String(error) };
  }
  return manifest;
}
