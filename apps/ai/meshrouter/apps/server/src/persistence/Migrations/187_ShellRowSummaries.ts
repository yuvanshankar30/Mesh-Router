import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What a chat row says about its work: the lines its turns changed and the agent's last words.
 * Rows are rebuilt while a chat streams, so neither may parse a payload per turn or message.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE orchestration_v2_projection_checkpoints ADD COLUMN additions INTEGER`;
  yield* sql`ALTER TABLE orchestration_v2_projection_checkpoints ADD COLUMN deletions INTEGER`;

  // A checkpoint without files keeps null, which adds nothing to a sum and saves rewriting its row.
  // The CASE keeps SQLite from parsing a payload before json_valid has passed it, and a count is
  // read only from an object, since json_extract fails on text that is not JSON.
  const total = (field: "additions" | "deletions") =>
    sql.literal(`(
      SELECT CAST(TOTAL(MIN(MAX(
        CASE WHEN file.type = 'object' AND json_type(file.value, '$.${field}') = 'integer'
          THEN json_extract(file.value, '$.${field}') ELSE 0 END, 0), 2147483647)) AS INTEGER)
      FROM json_each(payload_json, '$.files') AS file
    )`);
  yield* sql`
    UPDATE orchestration_v2_projection_checkpoints
    SET additions = ${total("additions")}, deletions = ${total("deletions")}
    WHERE CASE WHEN json_valid(payload_json)
      THEN json_array_length(payload_json, '$.files') > 0 END
  `;

  // Without run_id as a key, SQLite reads every row again to check it.
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_checkpoints_changes_idx
    ON orchestration_v2_projection_checkpoints(thread_id, additions, deletions, run_id)
    WHERE status = 'ready' AND run_id IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_messages_latest_reply_idx
    ON orchestration_v2_projection_messages(run_id, created_at DESC, message_id DESC)
    WHERE role = 'assistant' AND streaming = 0
  `;
});
