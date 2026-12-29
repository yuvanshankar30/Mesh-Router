/**
 * The Apple Watch app's calls. watchOS allows apps plain HTTPS but no WebSocket, and T3 takes
 * messages only over one, so these answer in a few small lists and send in one request.
 */
import { type Env, type GateConfig, LIMITS } from "./config.ts";
import { jsonUpTo } from "./http.ts";
import { isRunning, jobAgents, type JobThread } from "./job.ts";
import type { Computer } from "./settings.ts";
import { computer, requestHeaders, startsWithin } from "./proxy.ts";

export type WatchInput = Record<string, unknown>;
export type WatchReply = { status: number; body: unknown };
type Upstream = NonNullable<ReturnType<typeof computer>>;

const PROTOCOL = "2";
/** The computer answered, but does not accept the gate's own token (wrong or expired). */
const TOKEN_REFUSED = "computer_token";
const TIMEOUT_MS = 20_000;
const THREADS = 25;
const MESSAGES = 30;
const MESSAGE_CHARS = 4000;
/** A Worker's calls are limited. Pressing stop again reaches the rest. */
const STOPS = 40;
/** How long a chat waits for a list only its count of agents needs: its own computer's, a linked one's. */
const LIST_TIMEOUT_MS = 5_000;
const LINKED_TIMEOUT_MS = 3_000;
/** How long the count then leaves a linked computer out, so that not every look waits for it. */
const SILENCE_MS = 60_000;
const silentUntil = new Map<string, number>();
const PROBLEM_CHARS = 300;

class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const ID = /^[\w:.%-]{1,200}$/;
// OpenRouter's "latest" models start with "~".
const MODEL = /^[\w./:@+~-]{1,160}$/;

function field(input: WatchInput, name: string, shape: RegExp): string;
function field(input: WatchInput, name: string, shape: RegExp, optional: true): string | undefined;
function field(input: WatchInput, name: string, shape: RegExp, optional?: true) {
  const value = input[name];
  if (optional && (value === undefined || value === "")) return undefined;
  if (typeof value !== "string" || !shape.test(value)) throw new Refused(400, "bad_request");
  return value;
}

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
    throw new Refused(502, response.status === 401 ? TOKEN_REFUSED : "computer_refused");
  }
  socket.binaryType = "arraybuffer";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise((resolve, reject) => {
      const fail = () => reject(new Refused(502, "computer_refused"));
      // Unlike a refusal, the message may have arrived, so it must be sent again as the same one.
      const lost = () => reject(new Refused(504, "computer_slow"));
      timer = setTimeout(() => reject(new Refused(504, "computer_slow")), TIMEOUT_MS);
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
  headers.set("x-t3-orchestration-protocol", PROTOCOL);
  const whole = AbortSignal.timeout(timeout);
  const send = (signal: AbortSignal) =>
    upstream.send(path, { headers, redirect: "manual", signal });
  const response = await (startMs === undefined
    ? send(whole)
    : startsWithin(startMs, (start) => send(AbortSignal.any([start, whole]))));
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) throw new Refused(404, "not_found");
    throw new Refused(502, response.status === 401 ? TOKEN_REFUSED : "computer_refused");
  }
  return jsonUpTo(response, LIMITS.watchBytes);
}

type Option = { id: string; value: string | boolean };
type Selection = { instanceId: string; model: string; options?: Option[] };
type Thread = JobThread & {
  projectId: string;
  title: string;
  updatedAt: string;
  status?: string;
  activeRunId?: string | null;
  lastError?: string | null;
  pendingRuntimeRequest?: unknown;
  hasActionableProposedPlan?: boolean;
  archivedAt?: string | null;
  deletedAt?: string | null;
  modelSelection: Selection;
};
type Shell = {
  threads: Thread[];
  projects: { id: string; title: string; archivedAt?: string | null }[];
};
type Detail = {
  projection: {
    thread: Thread;
    runs: { id: string; status: string }[];
    runtimeRequests: { status?: string }[];
    messages: {
      id: string;
      role: string;
      text: string;
      createdAt: string;
      createdBy?: string;
      creationSource?: string;
      notification?: { summary?: string };
      streaming?: boolean;
    }[];
    turnItems?: { type: string; runId?: string | null; failure?: { message?: string } }[];
  };
};

/** The ones Stop can stop. A queued run waits for its turn, or for a person after a Stop. */
const ACTIVE = new Set(["preparing", "starting", "running"]);

function state(thread: Thread): "working" | "waiting" | "failed" | "done" {
  if (thread.pendingRuntimeRequest || thread.hasActionableProposedPlan) return "waiting";
  if (thread.activeRunId) return "working";
  return thread.status === "failed" || thread.lastError ? "failed" : "done";
}

/** How the server reports an agent that ended to the chat it works for, with ids meant for the chat's agent. */
const AGENT_ENDED =
  /^Delegated task (?:(?:"(.*)" )?\[(\w+)\](?: in child thread \S+)? \(…[^)\s]*\)|\S+ reached a terminal state)/gm;

/**
 * One message as the watch shows it. An agent's or the server's own message also has the role
 * "user", but is not the person's, so `from` names its sender. An agent's report becomes one line.
 */
function shownMessage(message: Detail["projection"]["messages"][number]) {
  const { id, role, createdAt: at } = message;
  const user = role === "user";
  const from =
    user && message.createdBy === "agent"
      ? message.creationSource === "server"
        ? "server"
        : "agent"
      : undefined;
  let { text } = message;
  let cut = false;
  if (from === "server") {
    const ended = [...text.matchAll(AGENT_ENDED)].map(
      ([, title, status = "finished"]) => `Agent ${title ? `"${title}" ` : ""}${status}.`,
    );
    cut = ended.length > 0;
    text = cut ? ended.join("\n") : (message.notification?.summary ?? text);
  }
  return {
    id,
    mine: user && !from,
    ...(from ? { from } : {}),
    text: text.slice(0, MESSAGE_CHARS),
    cut: cut || text.length > MESSAGE_CHARS,
    at,
  };
}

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
          projects: shell.projects
            .filter((project) => !project.archivedAt)
            .map(({ id, title }) => ({ id, title })),
          threads: shell.threads
            .filter((t) => !t.archivedAt && !t.deletedAt && !t.lineage?.parentThreadId)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, THREADS)
            .map((thread) => ({
              id: thread.id,
              project: thread.projectId,
              title: thread.title,
              updatedAt: thread.updatedAt,
              state: state(thread),
              account: thread.modelSelection.instanceId,
              model: thread.modelSelection.model,
            })),
        };
      } catch (error) {
        if (error instanceof Refused && error.code === TOKEN_REFUSED)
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
  const { projection } = detail as Detail;
  const run = projection.runs.findLast((one) => ACTIVE.has(one.status));
  const last = projection.runs.at(-1);
  const waiting = projection.runtimeRequests.some((one) => one.status === "pending");
  const state = waiting
    ? "waiting"
    : run
      ? "working"
      : last?.status === "failed"
        ? "failed"
        : "done";
  const problem =
    state === "failed"
      ? projection.turnItems?.findLast((one) => one.type === "error" && one.runId === last?.id)
          ?.failure?.message
      : undefined;
  return {
    status: 200,
    body: {
      id,
      title: projection.thread.title,
      state,
      ...(problem ? { problem: problem.slice(0, PROBLEM_CHARS) } : {}),
      run: run?.id ?? null,
      ...(job
        ? {
            agents: {
              running: job.agents.length,
              // The watch says that the others can't be stopped from there.
              stoppable: job.agents.filter((agent) => agent.ends).length,
              unreached: job.unreached,
            },
          }
        : {}),
      account: projection.thread.modelSelection.instanceId,
      model: projection.thread.modelSelection.model,
      options: projection.thread.modelSelection.options ?? [],
      messages: projection.messages
        .filter(({ role, text }) => (role === "user" || role === "assistant") && text.trim())
        .slice(-MESSAGES)
        .map(shownMessage),
    },
  };
}

type Provider = {
  instanceId: string;
  driver: string;
  displayName?: string;
  enabled: boolean;
  status: string;
  models?: Model[];
  apiProvider?: { name: string };
};
const MODES = ["approval-required", "auto-accept-edits", "auto", "full-access"];
type Config = {
  providers: Provider[];
  settings?: {
    defaultRuntimeMode?: string;
    projectSettingsOverrides?: Record<string, { defaultRuntimeMode?: string }>;
  };
  managedPolicy?: { limits?: { maxRuntimeMode?: string } };
  environment?: { capabilities?: { threadStop?: boolean } };
};
type Model = {
  slug: string;
  name?: string;
  isDefault?: boolean;
  capabilities?: { optionDescriptors?: Descriptor[] } | null;
};
type Descriptor = { id: string; label: string } & (
  | { type: "boolean"; currentValue?: boolean }
  | {
      type: "select";
      currentValue?: string;
      options: { id: string; label: string; isDefault?: boolean }[];
      promptInjectedValues?: string[];
    }
);

type Shown = Option & {
  label: string;
  choices?: { id: string; label: string }[];
  on?: Option["value"];
  off?: Option["value"];
};

/**
 * What the watch shows for one option: a list, or a switch that sends `on` or `off`. ChatGPT's
 * priority tier is its fast mode, so it gets the same switch as Claude's.
 */
function option(one: Descriptor): Shown[] {
  const { id, label } = one;
  if (one.type === "boolean") {
    return [{ id, label, on: true, off: false, value: one.currentValue ?? false }];
  }
  // These work only as words in the prompt (Ultrathink), which the watch does not add.
  const usable = one.options.filter((choice) => !one.promptInjectedValues?.includes(choice.id));
  const current = usable.find((choice) => choice.id === one.currentValue);
  const value = (current ?? usable.find((choice) => choice.isDefault))?.id;
  if (usable.length < 2 || !value) return [];
  if (id === "serviceTier" && one.options.some((choice) => choice.id === "priority")) {
    return [{ id, label: "Fast Mode", on: "priority", off: "default", value }];
  }
  return [{ id, label, choices: usable.map(({ id, label }) => ({ id, label })), value }];
}

/** The signed-in accounts of one computer, with their models and the one each would use. */
async function accounts(upstream: Upstream): Promise<WatchReply> {
  const { providers } = (await rpc(upstream, "server.getConfig", {})) as Config;
  return {
    status: 200,
    body: {
      accounts: providers.flatMap((provider) => {
        const models = (provider.models ?? []).filter((one) => one.slug);
        // Some services mark no model as their default. The other apps then use the first.
        const model = models.find((one) => one.isDefault) ?? models[0];
        if (!provider.enabled || provider.status !== "ready" || !model) return [];
        return [
          {
            id: provider.instanceId,
            kind: provider.driver,
            name: provider.displayName ?? provider.instanceId,
            ...(provider.apiProvider ? { service: provider.apiProvider.name } : {}),
            model: model.slug,
            models: models.map((one) => ({
              id: one.slug,
              name: one.name ?? one.slug,
              options: (one.capabilities?.optionDescriptors ?? []).flatMap(option),
            })),
          },
        ];
      }),
    },
  };
}

/** The model a message asks for. Without one, a chat keeps what it has. */
function selection(input: WatchInput): Selection | undefined {
  const instanceId = field(input, "account", ID, true);
  const model = field(input, "model", MODEL, true);
  if (!instanceId || !model) return undefined;
  const { options = [] } = input;
  if (!Array.isArray(options) || options.length > 12) throw new Refused(400, "bad_request");
  return {
    instanceId,
    model,
    options: options.map((one: WatchInput) => ({
      id: field(one ?? {}, "id", ID),
      value: typeof one.value === "boolean" ? one.value : field(one, "value", ID),
    })),
  };
}

/** What a new chat may do without asking: the computer's own setting, as in the other apps. */
async function runtimeMode(upstream: Upstream, project: string): Promise<string> {
  const { settings, managedPolicy } = (await rpc(upstream, "server.getConfig", {})) as Config;
  const rank = (mode: string | undefined) => Math.max(0, MODES.indexOf(mode ?? ""));
  const own = settings?.projectSettingsOverrides?.[project]?.defaultRuntimeMode;
  const limit = managedPolicy?.limits?.maxRuntimeMode;
  const wanted = rank(own ?? settings?.defaultRuntimeMode);
  return MODES[limit === undefined ? wanted : Math.min(wanted, rank(limit))]!;
}

/** `id` comes from the watch and names the message, so sending the same one twice is harmless. */
async function send(upstream: Upstream, input: WatchInput): Promise<WatchReply> {
  const id = field(input, "id", /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  const { text } = input;
  if (typeof text !== "string" || !text.trim()) throw new Refused(400, "bad_request");
  const threadId = field(input, "thread", ID, true);
  const modelSelection = selection(input);
  const title = text.trim().replace(/\s+/g, " ").slice(0, 80);

  if (threadId) {
    await rpc(upstream, "orchestration.dispatchCommand", {
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "mobile",
      commandId: `watch:${id}`,
      threadId,
      messageId: id,
      text,
      attachments: [],
      ...(modelSelection ? { modelSelection } : {}),
      deliveryIntent: "auto",
      dispatchMode: { type: "start_immediately" },
    });
    return { status: 200, body: { thread: threadId } };
  }

  if (!modelSelection) throw new Refused(400, "bad_request");
  const projectId = field(input, "project", ID);
  await rpc(upstream, "orchestration.launchThread", {
    commandId: `watch:${id}`,
    creationSource: "mobile",
    threadId: id,
    projectId,
    title,
    generateTitle: true,
    modelSelection,
    runtimeMode: await runtimeMode(upstream, projectId!),
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    initialMessage: { messageId: `${id}:1`, text, attachments: [] },
  });
  return { status: 200, body: { thread: id } };
}

async function stop(upstream: Upstream, input: WatchInput): Promise<WatchReply> {
  await rpc(upstream, "orchestration.dispatchCommand", {
    type: "run.interrupt",
    commandId: `watch:${crypto.randomUUID()}`,
    threadId: field(input, "thread", ID),
    runId: field(input, "run", ID),
  });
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
  const root = { computer: computerId, thread: field(input, "thread", ID) };
  const job = await runningAgents(config, env, computers, root);
  if (!job) throw new Refused(503, "computer_offline");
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
      if (!whole && !thread.activeRunId) throw new Refused(502, "computer_refused");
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
  if (failed) throw new Refused(502, "stop_incomplete");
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
    if (!entry) throw new Refused(404, "unknown_computer");
    const { id } = entry;
    const upstream = computer(config, env, entry);
    if (!upstream) throw new Refused(503, "computer_offline");
    if (action === "GET thread")
      return await thread(config, env, computers, id, upstream, field(input, "thread", ID));
    if (action === "POST stop-agents") return await stopAgents(config, env, computers, id, input);
    if (action === "GET accounts") return await accounts(upstream);
    if (action === "POST send") return await send(upstream, input);
    if (action === "POST stop") return await stop(upstream, input);
    throw new Refused(404, "not_found");
  } catch (error) {
    if (error instanceof Refused) return { status: error.status, body: { error: error.code } };
    return { status: 503, body: { error: "computer_offline" } };
  }
}
