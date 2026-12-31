import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@meshrouter/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const file = (additions: unknown, deletions: unknown) => ({
  path: "src/main.ts",
  kind: "modified",
  additions,
  deletions,
});

// Payloads a damaged or hand-edited database can hold. One failure here would stop the server
// from starting, so each must pass and leave a number a chat row can show.
const payloads: Record<string, readonly [payload: string, expected: ReadonlyArray<number | null>]> =
  {
    sums: [JSON.stringify({ files: [file(30, 4), file(1, 0)] }), [31, 4]],
    "no files": [JSON.stringify({ files: [] }), [null, null]],
    "missing files": ["{}", [null, null]],
    "files is text": [JSON.stringify({ files: "none" }), [null, null]],
    "files is null": [JSON.stringify({ files: null }), [null, null]],
    "files is an object": [JSON.stringify({ files: { a: file(1, 1) } }), [null, null]],
    "not an object": ["[1, 2]", [null, null]],
    "broken JSON": ['{"files":[{"additions":5', [null, null]],
    "empty text": ["", [null, null]],
    "odd entries": [
      JSON.stringify({ files: ["{", null, 7, [file(9, 9)], {}, file(2, 3)] }),
      [2, 3],
    ],
    "odd counts": [
      JSON.stringify({
        files: [file("9", null), file(-5, 1.5), file({ a: 1 }, [2]), file(true, false), file(4, 6)],
      }),
      [4, 6],
    ],
    "huge counts": [
      `{"files":[${Array(3).fill('{"additions":9223372036854775807,"deletions":1}').join()},{"additions":1e999}]}`,
      [3 * 2_147_483_647, 3],
    ],
  };

it.effect("187_ShellRowSummaries fills line totals once and survives odd payloads", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 186 });
    for (const [index, [id, [payload]]] of Object.entries(payloads).entries()) {
      yield* sql`
        INSERT INTO orchestration_v2_projection_checkpoints
          (checkpoint_id, thread_id, scope_id, run_id, node_id, ordinal_within_scope, status,
            captured_at, payload_json)
        VALUES (${id}, 'thread', 'scope', ${id}, 'node', ${index}, 'ready', '2026-12-01', ${payload})
      `;
    }

    yield* runMigrations({ toMigrationInclusive: 187 });

    const rows = yield* sql<{
      readonly id: string;
      readonly additions: number | null;
      readonly deletions: number | null;
    }>`SELECT checkpoint_id AS id, additions, deletions FROM orchestration_v2_projection_checkpoints`;
    assert.deepEqual(
      Object.fromEntries(rows.map((row) => [row.id, [row.additions, row.deletions]])),
      Object.fromEntries(Object.entries(payloads).map(([id, [, expected]]) => [id, expected])),
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
