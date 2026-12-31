// The test Worker, counting the rows the free plan bills: it allows 5 million read and 100 000
// written a day, and the gate's object does not start again once either is used up. Never deployed.
import type { Env } from "../src/config.ts";
import worker, { Gate as Test } from "./worker.ts";

type Cursor = { rowsRead: number; rowsWritten: number };
type Tally = { cursors: Cursor[]; alarms: number };

export class Gate extends Test {
  declare tally: Tally;

  constructor(ctx: DurableObjectState, env: Env) {
    // Counted from before the constructor: a start has its own reads and writes.
    const tally: Tally = { cursors: [], alarms: 0 };
    const sql = ctx.storage.sql;
    const exec = sql.exec.bind(sql);
    sql.exec = ((query: string, ...values: unknown[]) => {
      const cursor = exec(query, ...values);
      tally.cursors.push(cursor);
      return cursor;
    }) as typeof sql.exec;
    const setAlarm = ctx.storage.setAlarm.bind(ctx.storage);
    ctx.storage.setAlarm = (time) => {
      tally.alarms += 1;
      return setAlarm(time);
    };
    super(ctx, env);
    this.tally = tally;
  }

  /** The rows since this was last asked. Setting an alarm is billed as a row written. */
  take() {
    let read = 0;
    let written = this.tally.alarms;
    for (const cursor of this.tally.cursors) {
      read += cursor.rowsRead;
      written += cursor.rowsWritten;
    }
    this.tally = Object.assign(this.tally, { alarms: 0 });
    this.tally.cursors.length = 0;
    return { read, written };
  }

  /** Saved chats of the one person in the settings, oldest first, as `s0`, `s1` and so on. */
  seed(count: number) {
    for (let i = 0; i < count; i++)
      this.ctx.storage.sql.exec(
        "INSERT INTO saved (person, computer, session, updated, row) VALUES ('owner', 'pc', ?, ?, '{}')",
        `s${i}`,
        new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      );
  }

  kept() {
    return this.ctx.storage.sql
      .exec<{ session: string }>("SELECT session FROM saved ORDER BY updated")
      .toArray()
      .map(({ session }) => session);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/__meter/")) return worker.fetch(request, env, ctx);
    const stub = env.GATE.get(env.GATE.idFromName("gate")) as unknown as Gate;
    if (url.pathname === "/__meter/seed") await stub.seed(Number(url.searchParams.get("count")));
    if (url.pathname === "/__meter/kept") return Response.json(await stub.kept());
    return Response.json(await stub.take());
  },
};
