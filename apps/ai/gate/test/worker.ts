// The production Worker plus the few levers the tests need. Never deployed.
import { type Env, LIMITS } from "../src/config.ts";
import handler, { Gate as Production } from "../src/index.ts";

// Waiting out the real limits would take most of a minute.
Object.assign(LIMITS, { connectMs: 2000, previewConnectMs: 8000, readMs: 2000, watchListMs: 2000 });

export class Gate extends Production {
  async age(ms: number) {
    this.ctx.storage.sql.exec("UPDATE sessions SET created = created - ?, seen = seen - ?", ms, ms);
    this.ctx.storage.sql.exec("UPDATE devices SET removed = removed - ?", ms);
    await this.ctx.storage.setAlarm(Date.now() + 2500);
  }
  ageCodes(ms: number) {
    this.ctx.storage.sql.exec("UPDATE one_time_codes SET created = created - ?", ms);
  }
  ageConnects(ms: number) {
    this.ctx.storage.sql.exec("UPDATE connects SET created = created - ?", ms);
  }
  renameConnects(email: string) {
    this.ctx.storage.sql.exec("UPDATE connects SET email = ?", email);
  }
  async dropAlarm() {
    await this.ctx.storage.deleteAlarm();
  }
  async rearm() {
    await this.arm();
  }
  reset() {
    this.ctx.storage.sql.exec("DELETE FROM rate");
    this.busy.clear();
  }
  rename(email: string) {
    this.ctx.storage.sql.exec("UPDATE sessions SET email = ?", email);
  }
  forgetEmails() {
    this.ctx.storage.sql.exec("DELETE FROM emails");
  }
  /** Rows the last save of the chat list read, which Cloudflare counts. */
  private lastSaveRead = 0;
  override saveRows(...input: Parameters<InstanceType<typeof Production>["saveRows"]>) {
    const { sql } = this.ctx.storage;
    const cursors: { rowsRead: number }[] = [];
    const exec = sql.exec;
    sql.exec = ((...query: Parameters<typeof exec>) => {
      const cursor = exec.apply(sql, query);
      cursors.push(cursor);
      return cursor;
    }) as typeof exec;
    try {
      return super.saveRows(...input);
    } finally {
      sql.exec = exec;
      this.lastSaveRead = cursors.reduce((sum, { rowsRead }) => sum + rowsRead, 0);
    }
  }
  savedReads() {
    return this.lastSaveRead;
  }
  /** Every table but the request counts, as text. */
  stored() {
    const { sql } = this.ctx.storage;
    return ["sessions", "children", "one_time_codes", "devices", "connects", "saved", "emails"]
      .map((table) => `${table} ${JSON.stringify(sql.exec(`SELECT * FROM ${table}`).toArray())}`)
      .join("\n");
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/__test/")) return handler.fetch(request, env, ctx);
    const stub = env.GATE.get(env.GATE.idFromName("gate")) as unknown as Gate;
    const value = url.searchParams.get("value") ?? "";
    if (url.pathname === "/__test/monitor") await stub.monitorComputers(Number(value));
    if (url.pathname === "/__test/reset") await stub.reset();
    if (url.pathname === "/__test/age") await stub.age(Number(value));
    if (url.pathname === "/__test/age-codes") await stub.ageCodes(Number(value));
    if (url.pathname === "/__test/age-connects") await stub.ageConnects(Number(value));
    if (url.pathname === "/__test/rename-connects") await stub.renameConnects(value);
    if (url.pathname === "/__test/drop-alarm") await stub.dropAlarm();
    if (url.pathname === "/__test/rearm") await stub.rearm();
    if (url.pathname === "/__test/rename") await stub.rename(value);
    if (url.pathname === "/__test/forget-emails") await stub.forgetEmails();
    if (url.pathname === "/__test/saved-reads")
      return new Response(String(await stub.savedReads()));
    if (url.pathname === "/__test/stored") return new Response(await stub.stored());
    // A live connection as the Worker would ask for it, without the Worker's own check.
    if (url.pathname.startsWith("/__test/relay/"))
      return stub.fetch(
        new Request(`https://gate.internal/${value}/ws`, {
          headers: { upgrade: "websocket", "x-gate-session": url.pathname.split("/")[3] ?? "" },
        }),
      );
    return new Response("ok");
  },
};
