/**
 * The Apple Watch app's calls. watchOS allows apps plain HTTPS but no WebSocket, and T3 takes
 * messages only over one, so these answer in a few small lists and send in one request.
 */
import type { Env, GateConfig } from "./config.ts";
import { computer, requestHeaders } from "./proxy.ts";
import type { Computer } from "./settings.ts";

export type WatchInput = Record<string, unknown>;
export type WatchReply = { status: number; body: unknown };
type Upstream = NonNullable<ReturnType<typeof computer>>;

const PROTOCOL = "2";
const TIMEOUT_MS = 20_000;
const THREADS = 25;
const MESSAGES = 30;
const MESSAGE_CHARS = 4000;

class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const ID = /^[\w:.%-]{1,200}$/;
const MODEL = /^[\w./:@+-]{1,160}$/;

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
    throw new Refused(502, "computer_refused");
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

async function read(upstream: Upstream, path: string): Promise<unknown> {
  const headers = requestHeaders(new Headers(), upstream.token);
  headers.set("x-t3-orchestration-protocol", PROTOCOL);
  const response = await upstream.send(path, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw response.status === 404
      ? new Refused(404, "not_found")
      : new Refused(502, "computer_refused");
  }
  return response.json();
}

type Option = { id: string; value: string | boolean };
type Selection = { instanceId: string; model: string; options?: Option[] };
type Thread = {
  id: string;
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
  lineage?: { parentThreadId?: string | null };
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
      streaming?: boolean;
    }[];
  };
};

/** The ones Stop can stop. A queued run waits for its turn, or for a person after a Stop. */
const ACTIVE = new Set(["preparing", "starting", "running"]);

function state(thread: Thread): "working" | "waiting" | "failed" | "done" {
  if (thread.pendingRuntimeRequest || thread.hasActionableProposedPlan) return "waiting";
  if (thread.activeRunId) return "working";
  return thread.status === "failed" || thread.lastError ? "failed" : "done";
}

async function home<E extends Env>(
  config: GateConfig<E>,
  env: E,
  computers: readonly Computer[],
): Promise<WatchReply> {
  const list = await Promise.all(
    computers.map(async ({ id, label }) => {
      const upstream = computer(config, env, id);
      const off = { id, label, online: false, projects: [], threads: [] };
      if (!upstream) return off;
      try {
        const shell = (await read(upstream, "/api/orchestration/shell")) as Shell;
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
      } catch {
        return off;
      }
    }),
  );
  return { status: 200, body: { computers: list } };
}

async function thread(upstream: Upstream, id: string): Promise<WatchReply> {
  const path = `/api/orchestration/threads/${encodeURIComponent(id)}/bounded`;
  const { projection } = (await read(upstream, path)) as Detail;
  const run = projection.runs.findLast((one) => ACTIVE.has(one.status));
  const last = projection.runs.at(-1);
  const waiting = projection.runtimeRequests.some((one) => one.status === "pending");
  return {
    status: 200,
    body: {
      id,
      title: projection.thread.title,
      state: waiting ? "waiting" : run ? "working" : last?.status === "failed" ? "failed" : "done",
      run: run?.id ?? null,
      account: projection.thread.modelSelection.instanceId,
      model: projection.thread.modelSelection.model,
      options: projection.thread.modelSelection.options ?? [],
      messages: projection.messages
        .filter(({ role, text }) => (role === "user" || role === "assistant") && text.trim())
        .slice(-MESSAGES)
        .map((message) => ({
          id: message.id,
          mine: message.role === "user",
          text: message.text.slice(0, MESSAGE_CHARS),
          cut: message.text.length > MESSAGE_CHARS,
          at: message.createdAt,
        })),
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
};
const MODES = ["approval-required", "auto-accept-edits", "auto", "full-access"];
type Config = {
  providers: Provider[];
  settings?: {
    defaultRuntimeMode?: string;
    projectSettingsOverrides?: Record<string, { defaultRuntimeMode?: string }>;
  };
  managedPolicy?: { limits?: { maxRuntimeMode?: string } };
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
        const model = provider.models?.find((one) => one.isDefault);
        if (!provider.enabled || provider.status !== "ready" || !model) return [];
        return [
          {
            id: provider.instanceId,
            kind: provider.driver,
            name: provider.displayName ?? provider.instanceId,
            model: model.slug,
            models: (provider.models ?? []).map((one) => ({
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

export async function watchCall<E extends Env>(
  config: GateConfig<E>,
  env: E,
  computers: readonly Computer[],
  action: string,
  input: WatchInput,
): Promise<WatchReply> {
  try {
    if (action === "GET home") return await home(config, env, computers);
    const id = computers.find((known) => known.id === input.computer)?.id;
    if (!id) throw new Refused(404, "unknown_computer");
    const upstream = computer(config, env, id);
    if (!upstream) throw new Refused(503, "computer_offline");
    if (action === "GET thread") return await thread(upstream, field(input, "thread", ID));
    if (action === "GET accounts") return await accounts(upstream);
    if (action === "POST send") return await send(upstream, input);
    if (action === "POST stop") return await stop(upstream, input);
    throw new Refused(404, "not_found");
  } catch (error) {
    if (error instanceof Refused) return { status: error.status, body: { error: error.code } };
    return { status: 503, body: { error: "computer_offline" } };
  }
}
