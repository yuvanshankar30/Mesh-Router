// oxlint-disable effecttsgo/node-builtin-import -- the case builds and inspects temporary folders directly.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as NetService from "@meshrouter/shared/Net";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

import { runCliWith } from "../binCli.ts";
import { unsureBackup } from "./backup.ts";

const CliTestLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
);

const write = (path: string, contents: string) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, contents);
};

it.effect("`meshrouter backup` then `meshrouter restore` carries every account's chats", () =>
  Effect.gen(function* () {
    const root = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "mesh-backup-cli-")),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
    );
    // A stand-in home, so no real chats are ever read.
    const home = NodePath.join(root, "home");
    const base = NodePath.join(root, "data");
    const stateDir = NodePath.join(base, "userdata");
    NodeFS.mkdirSync(stateDir, { recursive: true });
    const database = new NodeSqlite.DatabaseSync(NodePath.join(stateDir, "statev2.sqlite"));
    database.exec("CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT)");
    database.close();
    write(
      NodePath.join(stateDir, "settings.json"),
      JSON.stringify({
        providerInstances: {
          work: { driver: "claudeAgent", config: { homePath: NodePath.join(root, "work") } },
        },
      }),
    );
    write(NodePath.join(home, ".claude", "projects", "p", "a.jsonl"), "{}\n");
    write(NodePath.join(home, ".codex", "sessions", "rollout-b.jsonl"), "{}\n");
    write(NodePath.join(root, "work", "projects", "p", "c.jsonl"), "{}\n");
    write(NodePath.join(stateDir, "api-accounts", "api1", "projects", "p", "d.jsonl"), "{}\n");
    // An API account on Pi keeps its chats in a folder of Pi's own.
    const piChat = "api-accounts/api1/pi/sessions/--work--/2026-12-30T10-00-00-000Z_0199.jsonl";
    write(NodePath.join(stateDir, piChat), "{}\n");

    const run = (args: ReadonlyArray<string>) =>
      runCliWith(args).pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
        Effect.provideService(HostProcess.Environment, {}),
      );
    write(NodePath.join(stateDir, "keybindings.json"), "[]");
    write(NodePath.join(stateDir, "themes", "night.json"), "{}");
    yield* run(["backup", "--base-dir", base]);
    const backups = NodeFS.readdirSync(NodePath.join(base, "backups"));
    assert.lengthOf(backups, 1);
    const target = NodePath.join(root, "restored");
    const backup = NodePath.join(base, "backups", backups[0]!);
    yield* run(["restore", backup, "--check"]);
    assert.isFalse(NodeFS.existsSync(target));
    assert.strictEqual((yield* Effect.exit(run(["restore", backup])))._tag, "Failure");
    yield* run(["restore", backup, "--into", target]);

    for (const file of [
      "userdata/statev2.sqlite",
      "userdata/keybindings.json",
      "userdata/themes/night.json",
      "userdata/api-accounts/api1/projects/p/d.jsonl",
      `userdata/${piChat}`,
      "accounts/claude/claudeAgent/projects/p/a.jsonl",
      "accounts/claude/work/projects/p/c.jsonl",
      "accounts/codex/codex/sessions/rollout-b.jsonl",
    ]) {
      assert.isTrue(NodeFS.existsSync(NodePath.join(target, file)), file);
    }
    assert.isFalse(NodeFS.existsSync(NodePath.join(target, "userdata/settings.json")));
  }).pipe(Effect.scoped, Effect.provide(CliTestLayer)),
);

// An update takes a failed command to mean it must not go on. No test can make a real sync fail.
it("fails a backup whose folder could not be synced", () => {
  assert.include(unsureBackup({ path: "p", syncError: "no sync here" })?.message, "no sync here");
  assert.isUndefined(unsureBackup({ path: "p" }));
});
