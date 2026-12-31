/**
 * The Apple Watch app's calls. watchOS allows apps plain HTTPS but no WebSocket, and MeshRouter takes
 * messages only over one, so these answer in a few small lists and send in one request.
 */
import { type Env, type GateConfig, LIMITS } from "./config.ts";
import { jsonUpTo } from "./http.ts";
import { isRunning, jobAgents, type JobThread } from "./job.ts";
import type { Computer } from "./settings.ts";
import { computer, requestHeaders, startsWithin } from "./proxy.ts";
// The shapes are shared with the computers, which answer a Watch with no website the same way.
import {
  WATCH_ID,
  WATCH_KEY_REFUSED,
  watchAccounts,
  watchChat,
  watchField,
  type WatchInput,
  watchLists,
  watchMessage,
  type WatchModeSettings,
  type WatchProjection,
  type WatchProvider,
  WatchRefusal,
  watchRuntimeMode,
  watchStop,
  type WatchThread,
} from "../../meshrouter/packages/shared/src/watchAnswers.ts";
import { OLD_PROTOCOL_HEADER } from "../../meshrouter/packages/contracts/src/legacyNames.ts";

export type { WatchInput };
export type WatchReply = { status: number; body: unknown };
type Upstream = NonNullable<ReturnType<typeof computer>>;

const PROTOCOL = "2";
const TIMEOUT_MS = 20_000;
/** A Worker's calls are limited. Pressing stop again reaches the rest. */
const STOPS = 40;
/** How long a chat waits for a list only its count of agents needs: its own computer's, a linked one's. */
const LIST_TIMEOUT_MS = 5_000;
const LINKED_TIMEOUT_MS = 3_000;
/** How long the count then leaves a linked computer out, so that not every look waits for it. */
const SILENCE_MS = 60_000;
const silentUntil = new Map<string, number>();

/** One call over the computer's RPC socket, closed again right after the answer. */
async function rpc(upstream: Upstream, tag: string, payload: unknown): Promise<unknown> {
  const headers = requestHeaders(new Headers(), upstream.token);
  headers.set("upgrade", "websocket");
  const response = await upstream.send(`/ws?orchestrationProtocol=${PROTOCOL}`, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const socket = response.webSocket;
  if (response.status !== 101 || !socket) {
    await response.body?.cancel();
    throw new WatchRefusal(502, response.status === 401 ? WATCH_KEY_REFUSED : "computer_refused");
  }
  socket.binaryType = "arraybuffer";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise((resolve, reject) => {
      const fail = () => reject(new WatchRefusal(502, "computer_refused"));
      // Unlike a refusal, the message may have arrived, so it must be sent again as the same one.
      const lost = () => reject(new WatchRefusal(504, "computer_slow"));
      timer = setTimeout(() => reject(new WatchRefusal(504, "computer_slow")), TIMEOUT_MS);
      socket.addEventListener("close", lost);
      socket.addEventListener("error", lost);
      socket.addEventListener("message", ({ data }) => {
        try {
          const text = typeof data === "string" ? data : new TextDecoder().decode(data);
          for (const frame of [JSON.parse(text)].flat()) {
            if (frame._tag === "Defect" || frame._tag === "ClientProtocolError") return fail();
            if (frame._tag !== "Exit" || String(frame.requestId) !== "1") continue;
            if (frame.exit?._tag === "Success") resolve(frame.exit.value);
            else fail();
          }
        } catch {
          fail();
        }
      });
      socket.accept();
      socket.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
    });
  } finally {
    clearTimeout(timer ?? null);
    try {
      socket.close(1000);
    } catch {
      // Already closed.
    }
  }
}

/** `startMs` limits the wait for the first answer only, `timeout` the whole read. */
async function read(
  upstream: Upstream,
  path: string,
  { startMs, timeout = TIMEOUT_MS }: { startMs?: number; timeout?: number } = {},
): Promise<unknown> {
  const headers = requestHeaders(new Headers(), upstream.token);
  headers.set(OLD_PROTOCOL_HEADER, PROTOCOL);
  const whole = AbortSignal.timeout(timeout);
  const send = (signal: AbortSignal) =>
    upstream.send(path, { headers, redirect: "manual", signal });
  const response = await (startMs === undefined
    ? send(whole)
    : startsWithin(startMs, (start) => send(AbortSignal.any([start, whole]))));
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) throw new WatchRefusal(404, "not_found");
    throw new WatchRefusal(502, response.status === 401 ? WATCH_KEY_REFUSED : "computer_refused");
  }
  return jsonUpTo(response, LIMITS.watchBytes);
}

type Thread = JobThread & WatchThread;
type Shell = {
  threads: Thread[];
  projects: { id: string; title: string; archivedAt?: string | null }[];
};
type Config = {
  providers: WatchProvider[];
  environment?: { capabilities?: { threadStop?: boolean } };
} & WatchModeSettings;

async function home<E extends Env>(
  config: GateConfig<E>,
  env: E,
  computers: readonly Computer[],
): Promise<WatchReply> {
  // One that was never set up is left out, not called off. With none, the watch says none is on.
  const setUp = computers.filter((entry) => computer(config, env, entry));
  const list = await Promise.all(
    (setUp.length ? setUp : computers).map(async (entry) => {
      const { id, label } = entry;
      const upstream = computer(config, env, entry);
      const off = { id, label, online: false, projects: [], threads: [] };
      if (!upstream) return off;
      try {
        const shell = (await read(upstream, "/api/orchestration/shell", {
          startMs: LIMITS.watchListMs,
        })) as Shell;
        return {
          id,
          label,
          online: true,
          ...watchLists(shell),
        };
      } catch (error) {
        if (error instanceof WatchRefusal && error.code === WATCH_KEY_REFUSED)
          return { ...off, problem: "token" };
        // It may only be busy, so the watch keeps what it last showed.
        const slow =
          error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
        return slow ? { ...off, problem: "slow" } : off;
      }
    }),
  );
  return { status: 200, body: { computers: list } };
}

/**
 * The running agents of a chat's job, on every computer that answers, and how many linked ones
 * did not. Undefined when the chat's own computer does not list its threads, so the watch shows no
 * number rather than a wrong one. `skipSilent` leaves out a computer that kept a recent look waiting.
 */
async function runningAgents<E extends Env>(
  config: GateConfig<E>,
  env: E,
  computers: readonly Computer[],
  root: { computer: string; thread: string },
  skipSilent = false,
) {
  const lists = new Map<string, Thread[]>();
  let unreached = 0;
  await Promise.all(
    computers.map(async (entry) => {
      const { id } = entry;
      const upstream = computer(config, env, entry);
      if (!upstream) return;
      const own = id === root.computer;
      if (skipSilent && !own && Date.now() < (silentUntil.get(id) ?? 0)) {
        unreached += 1;
        return;
      }
      try {
        const path = "/api/orchestration/shell";
        const timeout = own ? LIST_TIMEOUT_MS : LINKED_TIMEOUT_MS;
        const shell = (await read(upstream, path, { timeout })) as Shell;
        silentUntil.delete(id);
        lists.set(
          id,
          shell.threads.filter((t) => !t.deletedAt),
        );
      } catch (error) {
        if (own) return;
        unreached += 1;
        // One that refuses at once keeps nobody waiting, so it is asked again at the next look.
        if (error instanceof Error && error.name === "TimeoutError")
          silentUntil.set(id, Date.now() + SILENCE_MS);
      }
    }),
  );
  if (!lists.has(root.computer)) return undefined;
  const agents = jobAgents(root, lists).filter((agent) => isRunning(agent.thread));
  return { agents, unreached };
}

async function thread<E extends Env>(
  config: GateConfig<E>,
  env: E,
  computers: readonly Computer[],
  computerId: string,
  upstream: Upstream,
  id: string,
): Promise<WatchReply> {
  const path = `/api/orchestration/threads/${encodeURIComponent(id)}/bounded`;
  const [detail, job] = await Promise.all([
    read(upstream, path),
    runningAgents(config, env, computers, { computer: computerId, thread: id }, true),
  ]);
  const { projection } = detail as { projection: WatchProjection };
  const agents = job && {
    running: job.agents.length,
    stoppable: job.agents.filter((agent) => agent.ends).length,
    unreached: job.unreached,
  };
  return { status: 200, body: watchChat(id, projection, agents) };
}

/** The signed-in accounts of one computer, with their models and the one each would use. */
async function accounts(upstream: Upstream): Promise<WatchReply> {
  const { providers } = (await rpc(upstream, "server.getConfig", {})) as Config;
  return { status: 200, body: watchAccounts(providers) };
}

async function send(upstream: Upstream, input: WatchInput): Promise<WatchReply> {
  const message = watchMessage(input);
  if (message.kind === "reply") {
    await rpc(upstream, "orchestration.dispatchCommand", message.command);
  } else {
    const config = (await rpc(upstream, "server.getConfig", {})) as Config;
    const mode = watchRuntimeMode(config, message.project);
    await rpc(upstream, "orchestration.launchThread", message.launch(mode));
  }
  return { status: 200, body: { thread: message.thread } };
}

async function stop(upstream: Upstream, input: WatchInput): Promise<WatchReply> {
  const command = watchStop(input, `watch:${crypto.randomUUID()}`);
  await rpc(upstream, "orchestration.dispatchCommand", command);
  return { status: 200, body: {} };
}

/**
 * Stops the job's running agents, parents first. The chat's own reply keeps going. The answer says
 * when a linked computer was not reached, as text, since older watches read only text here.
 */
async function stopAgents<E extends Env>(
  config: GateConfig<E>,
  env: E,
  computers: readonly Computer[],
  computerId: string,
  input: WatchInput,
): Promise<WatchReply> {
  const root = { computer: computerId, thread: watchField(input, "thread", WATCH_ID) };
  const job = await runningAgents(config, env, computers, root);
  if (!job) throw new WatchRefusal(503, "computer_offline");
  const targets = job.agents.filter((agent) => agent.stoppable);
  const threadStop = new Map<string, boolean>();
  let failed = targets.length > STOPS;
  for (const { computer: at, thread } of targets.slice(0, STOPS)) {
    const upstream = computer(
      config,
      env,
      computers.find(({ id }) => id === at)!,
    )!;
    try {
      let whole = threadStop.get(at);
      if (whole === undefined) {
        const { environment } = (await rpc(upstream, "server.getConfig", {})) as Config;
        whole = environment?.capabilities?.threadStop === true;
        threadStop.set(at, whole);
      }
      // Older servers stop only a named run.
      if (!whole && !thread.activeRunId) throw new WatchRefusal(502, "computer_refused");
      await rpc(upstream, "orchestration.dispatchCommand", {
        ...(whole ? { type: "thread.stop" } : { type: "run.interrupt", runId: thread.activeRunId }),
        commandId: `watch:${crypto.randomUUID()}`,
        threadId: thread.id,
      });
    } catch {
      // The others are still worth stopping.
      failed = true;
    }
  }
  if (failed) throw new WatchRefusal(502, "stop_incomplete");
  return { status: 200, body: job.unreached > 0 ? { unreached: String(job.unreached) } : {} };
}

/** `computers` are the caller's own, and the only ones a call can reach or name. */
export async function watchCall<E extends Env>(
  config: GateConfig<E>,
  env: E,
  computers: readonly Computer[],
  action: string,
  input: WatchInput,
): Promise<WatchReply> {
  try {
    if (action === "GET home") return await home(config, env, computers);
    const entry = computers.find((known) => known.id === input.computer);
    if (!entry) throw new WatchRefusal(404, "unknown_computer");
    const { id } = entry;
    const upstream = computer(config, env, entry);
    if (!upstream) throw new WatchRefusal(503, "computer_offline");
    if (action === "GET thread")
      return await thread(
        config,
        env,
        computers,
        id,
        upstream,
        watchField(input, "thread", WATCH_ID),
      );
    if (action === "POST stop-agents") return await stopAgents(config, env, computers, id, input);
    if (action === "GET accounts") return await accounts(upstream);
    if (action === "POST send") return await send(upstream, input);
    if (action === "POST stop") return await stop(upstream, input);
    throw new WatchRefusal(404, "not_found");
  } catch (error) {
    if (error instanceof WatchRefusal) return { status: error.status, body: { error: error.code } };
    return { status: 503, body: { error: "computer_offline" } };
  }
}
