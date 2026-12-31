// oxlint-disable effecttsgo/node-builtin-import -- the cases build and inspect temporary folders directly.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as NodeSqliteClient from "@meshrouter/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach, describe, expect } from "vite-plus/test";

import { runMigrations } from "../persistence/Migrations.ts";
import {
  createBackup,
  isAllowedBackupPath,
  restoreBackup,
  verifyBackup,
  type ChatHome,
  type CreateBackupOptions,
} from "./chatBackup.ts";

const SECRET = "SECRET-MARKER-7f3a";
const VERSION = "1.2.3";
const ATTACHMENT = "thread-1-00000000-0000-4000-8000-000000000001";
const PICTURE = `${ATTACHMENT}.png`;

let root: string;
let stateDir: string;
let claudeHome: string;
let codexHome: string;
let output: string;
let homes: ChatHome[];

const write = (path: string, contents: string) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, contents);
};

const listFiles = (directory: string): string[] =>
  NodeFS.readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) =>
      NodePath.relative(directory, NodePath.join(entry.parentPath, entry.name)).replaceAll(
        "\\",
        "/",
      ),
    )
    .sort();

const withDatabase = <A>(path: string, use: (database: NodeSqlite.DatabaseSync) => A): A => {
  const database = new NodeSqlite.DatabaseSync(path);
  try {
    return use(database);
  } finally {
    database.close();
  }
};

// Fills every column the real schema requires, so the cases follow the migrations.
const insert = (
  database: NodeSqlite.DatabaseSync,
  table: string,
  values: Record<string, string | number>,
) => {
  const row: Record<string, string | number> = {};
  for (const column of database.prepare("SELECT * FROM pragma_table_info(?)").all(table)) {
    if (Number(column.notnull) === 1 && column.dflt_value === null) {
      row[String(column.name)] = String(column.type).includes("INT") ? 0 : "x";
    }
  }
  Object.assign(row, values);
  const names = Object.keys(row);
  database
    .prepare(`INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`)
    .run(...Object.values(row));
};

const options = (overrides: Partial<CreateBackupOptions> = {}): CreateBackupOptions => ({
  stateDir,
  outputDirectory: output,
  homes,
  accounts: [{ id: "claudeAgent", driver: "claudeAgent" }],
  appVersion: VERSION,
  now: day(1),
  ...overrides,
});

const backUp = async (overrides: Partial<CreateBackupOptions> = {}) =>
  (await createBackup(options(overrides)))!;

const restore = (backupPath: string, target = NodePath.join(root, "restored")) =>
  restoreBackup({ backupPath, targetDirectory: target, appVersion: VERSION });

const chats = (path: string) =>
  withDatabase(path, (database) =>
    database.prepare("SELECT value FROM test_chats ORDER BY value").all(),
  ).map((row) => String(row.value));

// The real schema, so the cases follow the migrations.
const createDatabase = Effect.suspend(() => {
  const filename = NodePath.join(stateDir, "statev2.sqlite");
  return runMigrations().pipe(
    Effect.provide(Layer.provideMerge(NodeSqliteClient.layer({ filename }), NodeServices.layer)),
    Effect.andThen(
      Effect.sync(() =>
        withDatabase(filename, (database) => {
          database.exec("PRAGMA journal_mode = WAL");
          database.exec("CREATE TABLE test_chats (value TEXT)");
          database.exec("INSERT INTO test_chats VALUES ('first'), ('second')");
          database.exec("CREATE TABLE test_refs (json TEXT)");
          database.exec(`INSERT INTO test_refs VALUES ('{"id":"${ATTACHMENT}"}')`);
          // The workflow engine creates its journal when it starts.
          database.exec("CREATE TABLE IF NOT EXISTS cluster_messages (payload TEXT)");
        }),
      ),
    ),
  );
});

const test = (name: string, run: (platform: NodeJS.Platform) => Promise<void> | void) =>
  it.effect(name, () =>
    Effect.gen(function* () {
      yield* createDatabase;
      const platform = yield* HostProcess.Platform;
      yield* Effect.promise(async () => run(platform));
    }),
  );

const day = (number: number) =>
  DateTime.toDateUtc(DateTime.makeUnsafe(`2026-01-0${number}T00:00:00Z`));

beforeEach(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "mesh-backup-")));
  stateDir = NodePath.join(root, "data", "userdata");
  claudeHome = NodePath.join(root, "claude-home");
  codexHome = NodePath.join(root, "codex-home");
  output = NodePath.join(root, "backups");
  homes = [
    { kind: "claude", id: "claudeAgent", path: claudeHome },
    { kind: "codex", id: "codex", path: codexHome },
  ];
  NodeFS.mkdirSync(stateDir, { recursive: true });
  write(NodePath.join(stateDir, "environment-id"), "environment-a");
  write(NodePath.join(stateDir, "attachments", PICTURE), "picture");
  write(NodePath.join(claudeHome, "projects", "p", "session.jsonl"), '{"n":1}\n');
  write(NodePath.join(claudeHome, "projects", "p", "session", "subagents", "a.meta.json"), "{}");
  write(NodePath.join(codexHome, "sessions", "2026", "rollout-1.jsonl"), '{"n":2}\n');
  write(NodePath.join(codexHome, "session_index.jsonl"), '{"n":3}\n');
});

afterEach(() => {
  NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("chat backup", () => {
  test("restores the same chats and attachments into an empty folder", async (platform) => {
    const backup = await backUp();
    const target = NodePath.join(root, "restored");
    NodeFS.mkdirSync(target);
    await restore(backup.path, target);

    expect(listFiles(target)).toEqual([
      "accounts/claude/claudeAgent/projects/p/session.jsonl",
      "accounts/claude/claudeAgent/projects/p/session/subagents/a.meta.json",
      "accounts/codex/codex/session_index.jsonl",
      "accounts/codex/codex/sessions/2026/rollout-1.jsonl",
      `userdata/attachments/${PICTURE}`,
      "userdata/statev2.sqlite",
    ]);
    expect(chats(NodePath.join(target, "userdata", "statev2.sqlite"))).toEqual(["first", "second"]);
    expect(
      NodeFS.readFileSync(NodePath.join(target, "userdata", "attachments", PICTURE), "utf8"),
    ).toBe("picture");
    if (platform !== "win32") {
      for (const path of [backup.path, target]) {
        for (const file of listFiles(path)) {
          expect(NodeFS.statSync(NodePath.join(path, file)).mode & 0o077).toBe(0);
        }
      }
      expect(NodeFS.statSync(backup.path).mode & 0o077).toBe(0);
    }
  });

  test("is consistent while the database and a chat file are being written", async () => {
    const writer = new NodeSqlite.DatabaseSync(NodePath.join(stateDir, "statev2.sqlite"));
    const transcript = NodePath.join(claudeHome, "projects", "p", "session.jsonl");
    writer.exec("BEGIN IMMEDIATE");
    writer.exec("INSERT INTO test_chats VALUES ('not committed')");
    NodeFS.appendFileSync(transcript, '{"n":');
    try {
      const backup = await backUp();
      await restore(backup.path);
    } finally {
      writer.exec("ROLLBACK");
      writer.close();
    }
    const restored = NodePath.join(root, "restored");
    expect(chats(NodePath.join(restored, "userdata", "statev2.sqlite"))).toEqual([
      "first",
      "second",
    ]);
    expect(
      NodeFS.readFileSync(
        NodePath.join(restored, "accounts/claude/claudeAgent/projects/p/session.jsonl"),
        "utf8",
      ),
    ).toBe('{"n":1}\n');
  });

  test("never holds a sign-in file, key or token", async (platform) => {
    for (const path of [
      NodePath.join(claudeHome, ".credentials.json"),
      NodePath.join(claudeHome, ".claude.json"),
      NodePath.join(claudeHome, "settings.json"),
      NodePath.join(claudeHome, "projects", "p", "auth.json"),
      NodePath.join(claudeHome, "projects", "p", "memory", "notes.md"),
      NodePath.join(codexHome, "auth.json"),
      NodePath.join(codexHome, "config.toml"),
      NodePath.join(codexHome, "sessions", "auth.json"),
      NodePath.join(stateDir, "secrets", "server-key.bin"),
      NodePath.join(stateDir, "settings.json"),
    ]) {
      write(path, SECRET);
    }
    if (platform !== "win32") {
      NodeFS.symlinkSync(
        NodePath.join(codexHome, "auth.json"),
        NodePath.join(codexHome, "sessions", "rollout-link.jsonl"),
      );
      NodeFS.symlinkSync(
        NodePath.join(stateDir, "secrets"),
        NodePath.join(stateDir, "attachments", "linked"),
      );
    }
    withDatabase(NodePath.join(stateDir, "statev2.sqlite"), (database) => {
      insert(database, "auth_pairing_links", { id: "1", credential: SECRET });
      insert(database, "auth_sessions", { session_id: "1", subject: SECRET });
      insert(database, "workflow_hooks", { hook_id: "1", token: SECRET });
      insert(database, "workflow_waits", { run_id: "1", name: "n", token: SECRET });
      insert(database, "scheduled_tasks", {
        task_id: "1",
        webhook_token: SECRET,
        webhook_secret: `${SECRET}-2`,
      });
      insert(database, "scheduled_task_webhook_deliveries", {
        delivery_id: "1",
        headers_json: SECRET,
      });
    });

    const backup = await backUp();

    for (const file of listFiles(backup.path)) {
      expect(
        NodeFS.readFileSync(NodePath.join(backup.path, file)).includes(SECRET),
        `${file} holds a secret`,
      ).toBe(false);
    }
    expect(listFiles(backup.path)).not.toContain("codex/codex/sessions/rollout-link.jsonl");
  });

  test("allows only chat files", () => {
    for (const path of [
      "codex/codex/auth.json",
      "claude/a/.credentials.json",
      "claude/a/projects/p/auth.json",
      "api/a/config.toml",
      "attachments/../secrets/key",
      "database/other.sqlite",
      "secrets/key",
      "app/settings.json",
      "app/themes/key.txt",
      "claude/../projects/p/s.jsonl",
      "api/a/pi/models.json",
      "api/a/pi/auth.json",
      "api/a/sessions/notes/s.jsonl",
    ]) {
      expect(isAllowedBackupPath(path), path).toBe(false);
    }
    for (const path of [
      "api/a/pi/sessions/--work-demo--/2026-12-30T10-00-00-000Z_0199.jsonl",
      "api/a/sessions/--work-demo--/2026-12-30T10-00-00-000Z_0199.jsonl",
    ]) {
      expect(isAllowedBackupPath(path), path).toBe(true);
    }
  });

  test("refuses a broken, half or newer backup and writes nothing", async () => {
    const backup = await backUp();
    const manifestPath = NodePath.join(backup.path, "manifest.json");
    const manifest = NodeFS.readFileSync(manifestPath, "utf8");
    const attachment = NodePath.join(backup.path, "attachments", PICTURE);
    const target = NodePath.join(root, "restored");
    const refused = async (message: string) => {
      await expect(restore(backup.path, target)).rejects.toThrow(message);
      expect(NodeFS.existsSync(target)).toBe(false);
    };

    NodeFS.writeFileSync(attachment, "changed");
    await refused("damaged");
    NodeFS.rmSync(attachment);
    await refused("incomplete");
    NodeFS.writeFileSync(attachment, "picture");
    await verifyBackup(backup.path, VERSION);

    const parsed = JSON.parse(manifest);
    for (const newer of [{ appVersion: "9.0.0" }, { migrationHead: 100_000 }]) {
      NodeFS.writeFileSync(manifestPath, JSON.stringify({ ...parsed, ...newer }));
      await refused("newer version");
    }
    NodeFS.writeFileSync(
      manifestPath,
      JSON.stringify({ ...parsed, files: [{ path: "codex/codex/auth.json" }] }),
    );
    await refused("does not belong");
    NodeFS.writeFileSync(manifestPath, manifest.slice(0, 40));
    await refused("damaged");
    NodeFS.rmSync(manifestPath);
    await refused("not a complete backup");
  });

  test("refuses a damaged database even when its checksum matches", async () => {
    const backup = await backUp();
    const manifestPath = NodePath.join(backup.path, "manifest.json");
    const manifest = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8"));
    const file = NodePath.join(backup.path, "database", "statev2.sqlite");
    // Only the page of one table, so the list of tables and the migrations can still be read.
    const { page, size } = withDatabase(file, (database) =>
      database
        .prepare(
          "SELECT rootpage AS page, page_size AS size FROM sqlite_schema, pragma_page_size WHERE name = 'test_chats'",
        )
        .get(),
    ) as { page: number; size: number };
    const bytes = NodeFS.readFileSync(file);
    bytes.fill(0x5a, (page - 1) * size, page * size);
    NodeFS.writeFileSync(file, bytes);
    const entry = manifest.files.find((listed: { path: string }) =>
      listed.path.startsWith("database/"),
    );
    entry.sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
    NodeFS.writeFileSync(manifestPath, JSON.stringify(manifest));
    await expect(verifyBackup(backup.path, VERSION)).rejects.toThrow("damaged");
    await expect(restore(backup.path)).rejects.toThrow("damaged");
    expect(NodeFS.existsSync(NodePath.join(root, "restored"))).toBe(false);
  });

  test("refuses an occupied folder and changes nothing in it", async () => {
    const backup = await backUp();
    const target = NodePath.join(root, "occupied");
    write(NodePath.join(target, "userdata", "statev2.sqlite"), "mine");

    await expect(restore(backup.path, target)).rejects.toThrow("not empty");
    expect(listFiles(target)).toEqual(["userdata/statev2.sqlite"]);
    expect(NodeFS.readFileSync(NodePath.join(target, "userdata", "statev2.sqlite"), "utf8")).toBe(
      "mine",
    );
  });

  test("keeps the newest and deletes only this computer's own older backups", async () => {
    write(NodePath.join(output, "notes.txt"), "mine");
    write(NodePath.join(output, "meshrouter-backup-20200101T000000000Z", "manifest.json"), "{}");
    // A folder a dead process id once claimed, and a copy that carries our manifest.
    write(
      NodePath.join(output, ".partial-999999999-meshrouter-backup-20200101T000000000Z", "a"),
      "",
    );
    const other = await backUp({ stateDir: NodePath.join(root, "other"), now: day(1) });
    const first = await backUp({ now: day(2), keep: 2 });
    const copy = NodePath.join(output, "meshrouter-backup-20210101T000000000Z");
    NodeFS.cpSync(first.path, copy, { recursive: true });
    await backUp({ now: day(3), keep: 2 });
    const last = await backUp({ now: day(4), keep: 2 });

    expect(last.removed).toEqual(["meshrouter-backup-20260102T000000000Z"]);
    expect(NodeFS.readdirSync(output).sort()).toEqual([
      ".partial-999999999-meshrouter-backup-20200101T000000000Z",
      "meshrouter-backup-20200101T000000000Z",
      "meshrouter-backup-20210101T000000000Z",
      NodePath.basename(other.path),
      "meshrouter-backup-20260103T000000000Z",
      "meshrouter-backup-20260104T000000000Z",
      "notes.txt",
    ]);
  });

  test("leaves nothing behind when the disk is too full or the copy fails", async () => {
    await expect(createBackup(options({ freeBytes: async () => 0 }))).rejects.toThrow(
      "Not enough free disk space",
    );
    expect(NodeFS.readdirSync(output)).toEqual([]);

    for (const suffix of ["", "-wal", "-shm"]) {
      NodeFS.rmSync(NodePath.join(stateDir, `statev2.sqlite${suffix}`), { force: true });
    }
    write(NodePath.join(stateDir, "statev2.sqlite"), "not a database".repeat(100));
    await expect(createBackup(options())).rejects.toThrow();
    expect(NodeFS.readdirSync(output)).toEqual([]);
  });

  test("has nothing to do before the first chat", async () => {
    const empty = options({ stateDir: NodePath.join(root, "new"), homes: [] });
    expect(await createBackup(empty)).toBeUndefined();
    expect(NodeFS.existsSync(output)).toBe(false);
  });

  test("keeps chats only Claude or Codex hold, with no database", async () => {
    const backup = await backUp({ stateDir: NodePath.join(root, "new") });
    await restore(backup.path);
    expect(listFiles(NodePath.join(root, "restored"))).toContain(
      "accounts/codex/codex/sessions/2026/rollout-1.jsonl",
    );
  });

  test("removes webhook requests, and never puts the unscrubbed copy with the backups", async () => {
    const request = {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}` },
      query: `key=${SECRET}`,
      body: SECRET,
    };
    withDatabase(NodePath.join(stateDir, "statev2.sqlite"), (database) => {
      insert(database, "workflow_runs", { run_id: "1", input_json: JSON.stringify(request) });
      database
        .prepare("INSERT INTO cluster_messages VALUES (?)")
        .run(JSON.stringify({ input: JSON.stringify(request) }));
    });

    let unscrubbed = "";
    const backup = await backUp({ afterSnapshot: (path) => void (unscrubbed = path) });

    expect(NodePath.relative(output, unscrubbed).startsWith("..")).toBe(true);
    expect(NodeFS.existsSync(unscrubbed)).toBe(false);
    const copy = NodePath.join(backup.path, "database", "statev2.sqlite");
    expect(NodeFS.readFileSync(copy).includes(SECRET)).toBe(false);
    // The run itself stays, so a restored server does not start it again.
    withDatabase(copy, (database) => {
      const row = database.prepare("SELECT input_json FROM workflow_runs").get()!;
      expect(JSON.parse(String(row.input_json))).toEqual({
        method: "POST",
        headers: {},
        query: "",
        body: "",
      });
    });
  });

  test("follows no link out of the account folders", async (platform) => {
    if (platform === "win32") return;
    const secrets = NodePath.join(root, "secrets");
    write(NodePath.join(secrets, "p", "key.jsonl"), SECRET);
    NodeFS.linkSync(
      NodePath.join(secrets, "p", "key.jsonl"),
      NodePath.join(claudeHome, "projects", "p", "hard.jsonl"),
    );
    NodeFS.rmSync(NodePath.join(stateDir, "environment-id"));
    NodeFS.symlinkSync(
      NodePath.join(secrets, "p", "key.jsonl"),
      NodePath.join(stateDir, "environment-id"),
    );
    write(NodePath.join(stateDir, "attachments", "unreferenced.bin"), SECRET);

    const backup = await backUp();
    for (const file of listFiles(backup.path)) {
      expect(NodeFS.readFileSync(NodePath.join(backup.path, file)).includes(SECRET), file).toBe(
        false,
      );
    }
    expect(backup.skipped).toEqual([NodePath.join(claudeHome, "projects", "p", "hard.jsonl")]);

    NodeFS.rmSync(NodePath.join(claudeHome, "projects"), { recursive: true });
    NodeFS.symlinkSync(secrets, NodePath.join(claudeHome, "projects"));
    await expect(createBackup(options({ now: day(2) }))).rejects.toThrow("leads outside");
  });

  test("copies a chat that moves while being copied, one backup at a time", async () => {
    const sessions = NodePath.join(codexHome, "sessions", "2026", "rollout-1.jsonl");
    const archived = NodePath.join(codexHome, "archived_sessions", "rollout-1.jsonl");
    let second: Promise<unknown> | undefined;
    const backup = await backUp({
      beforeCopy: async (path) => {
        if (path !== sessions || !NodeFS.existsSync(sessions)) return;
        second = createBackup(options({ now: day(2) })).catch((error: unknown) => error);
        await second;
        NodeFS.mkdirSync(NodePath.dirname(archived), { recursive: true });
        NodeFS.renameSync(sessions, archived);
      },
    });

    expect(String(await second)).toContain("Another backup");
    expect(listFiles(backup.path)).toContain("codex/codex/archived_sessions/rollout-1.jsonl");
  });

  test("reports a failed clean-up apart from the backup", async (platform) => {
    if (platform === "win32") return;
    const old = await backUp();
    NodeFS.chmodSync(old.path, 0o500);
    try {
      const backup = await backUp({ now: day(2), keep: 1 });
      expect(backup.cleanupError).toBeDefined();
      await verifyBackup(backup.path, VERSION);
    } finally {
      for (const name of NodeFS.readdirSync(output)) {
        NodeFS.chmodSync(NodePath.join(output, name), 0o700);
      }
    }
  });

  test("lets only one of two restores into a folder win, and it stays whole", async () => {
    const backup = await backUp();
    const results = await Promise.allSettled([restore(backup.path), restore(backup.path)]);

    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(listFiles(NodePath.join(root, "restored"))).toHaveLength(6);
    expect(NodeFS.readdirSync(root).filter((name) => name.startsWith(".meshrouter"))).toEqual([]);
  });

  test("restores only exactly what was checked", async () => {
    const backup = await backUp();
    const target = NodePath.join(root, "restored");
    const refused = async (run: Promise<unknown>, message: string) => {
      await expect(run).rejects.toThrow(message);
      expect(NodeFS.existsSync(target)).toBe(false);
    };

    const extra = NodePath.join(backup.path, "attachments", "extra.bin");
    NodeFS.writeFileSync(extra, "x");
    await refused(restore(backup.path), "does not belong");
    NodeFS.rmSync(extra);

    const manifestPath = NodePath.join(backup.path, "manifest.json");
    const manifest = NodeFS.readFileSync(manifestPath, "utf8");
    const parsed = JSON.parse(manifest);
    for (const [path, message] of [
      ["database/state.sqlite", "exactly its one database"],
      ["claude/a/projects/p/NUL.jsonl", "does not belong"],
      ["claude/a/projects/p./s.jsonl", "does not belong"],
    ]) {
      NodeFS.writeFileSync(
        manifestPath,
        JSON.stringify({ ...parsed, files: [...parsed.files, { path }] }),
      );
      await refused(restore(backup.path), message!);
    }
    NodeFS.writeFileSync(manifestPath, manifest);

    await refused(
      restoreBackup({
        backupPath: backup.path,
        targetDirectory: target,
        appVersion: VERSION,
        beforeCopy: (path) => {
          if (path.endsWith(PICTURE)) NodeFS.writeFileSync(path, "swapped");
        },
      }),
      "damaged",
    );
  });

  test("retries when an attachment goes missing after the database was copied", async () => {
    const picture = NodePath.join(stateDir, "attachments", PICTURE);
    const away = NodePath.join(root, "away.png");
    let snapshots = 0;
    const backup = await backUp({
      afterSnapshot: () => {
        snapshots += 1;
        if (snapshots === 1) NodeFS.renameSync(picture, away);
        else NodeFS.renameSync(away, picture);
      },
    });

    expect(listFiles(backup.path)).toContain(`attachments/${PICTURE}`);
  });

  test("deletes no folder it cannot tell is its own", async () => {
    const foreign = NodePath.join(output, ".partial-mine");
    write(NodePath.join(foreign, "keep"), "mine");
    write(NodePath.join(stateDir, "backup-scratch", "keep"), "mine");
    write(
      NodePath.join(stateDir, "backup-folders.json"),
      JSON.stringify([{ path: foreign, id: "mine", partial: true, identity: "0:0" }]),
    );

    await backUp();

    expect(listFiles(foreign)).toEqual(["keep"]);
    expect(listFiles(NodePath.join(stateDir, "backup-scratch"))).toEqual(["keep"]);
  });

  test("tells a published backup apart from a synced one, and then trims nothing", async () => {
    const older = await backUp();
    const backup = await backUp({
      now: day(2),
      keep: 1,
      syncPublished: () => Promise.reject(new TypeError("no sync here")),
    });

    expect(backup.syncError).toContain("no sync here");
    await verifyBackup(backup.path, VERSION);
    await verifyBackup(older.path, VERSION);
  });

  test("refuses folders that other people can change", async (platform) => {
    if (platform === "win32") return;
    const shared = NodePath.join(root, "shared");
    NodeFS.mkdirSync(shared);
    NodeFS.chmodSync(shared, 0o777);

    await expect(
      createBackup(options({ outputDirectory: NodePath.join(shared, "backups") })),
    ).rejects.toThrow("Other people can change");
    const backup = await backUp();
    await expect(restore(backup.path, NodePath.join(shared, "restored"))).rejects.toThrow(
      "Other people can change",
    );
  });

  test("keeps a last line too long to check, and sizes a linked database's log", async (platform) => {
    const transcript = NodePath.join(claudeHome, "projects", "p", "session.jsonl");
    NodeFS.appendFileSync(transcript, "x".repeat(17 * 1024 * 1024));
    if (platform === "win32") return;
    const database = NodePath.join(stateDir, "statev2.sqlite");
    const moved = NodePath.join(root, "moved.sqlite");
    NodeFS.renameSync(database, moved);
    NodeFS.symlinkSync(moved, database);
    const writer = new NodeSqlite.DatabaseSync(moved);
    try {
      writer.exec("PRAGMA wal_autocheckpoint = 0");
      writer.exec("CREATE TABLE big (value BLOB)");
      writer.exec("INSERT INTO big VALUES (zeroblob(100000000))");
      const needed = await createBackup(options({ freeBytes: async () => 0 })).catch(String);
      expect(Number(/about (\d+) MB/.exec(String(needed))![1])).toBeGreaterThan(300);
      writer.exec("DROP TABLE big");
    } finally {
      writer.close();
    }

    const backup = await backUp();
    const copy = NodePath.join(backup.path, "claude/claudeAgent/projects/p/session.jsonl");
    expect(NodeFS.statSync(copy).size).toBe(NodeFS.statSync(transcript).size);
  });
});
