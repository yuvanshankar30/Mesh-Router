/**
 * What the Apple Watch app is told and what it may ask. The website's gate and a computer the
 * Watch asks itself both answer from here, so the Watch reads one set of shapes.
 *
 * Imports nothing: the gate (apps/ai/gate) bundles this file by its path.
 */

/** How many chats of one computer the Watch lists. */
export const WATCH_THREADS = 25;
const MESSAGES = 30;
const MESSAGE_CHARS = 4000;
const PROBLEM_CHARS = 300;

/** The computer answered, but does not accept the key it was sent (wrong, ended or removed). */
export const WATCH_KEY_REFUSED = "computer_token";

/** A call that gets no answer, with the status and the code the Watch reads. */
// oxlint-disable-next-line effecttsgo/extends-native-error -- This file imports nothing, Effect included, and both callers catch it by class.
export class WatchRefusal extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export type WatchInput = Record<string, unknown>;

export const WATCH_ID = /^[\w:.%-]{1,200}$/;
// OpenRouter's "latest" models start with "~".
const MODEL = /^[\w./:@+~-]{1,160}$/;
const MESSAGE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function watchField(input: WatchInput, name: string, shape: RegExp): string;
export function watchField(
  input: WatchInput,
  name: string,
  shape: RegExp,
  optional: true,
): string | undefined;
export function watchField(input: WatchInput, name: string, shape: RegExp, optional?: true) {
  const value = input[name];
  if (optional && (value === undefined || value === "")) return undefined;
  if (typeof value !== "string" || !shape.test(value)) throw new WatchRefusal(400, "bad_request");
  return value;
}

type Option = { readonly id: string; readonly value: string | boolean };
type Selection = {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<Option> | undefined;
};

export type WatchThread = {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly status?: string | undefined;
  readonly activeRunId?: string | null | undefined;
  readonly lastError?: string | null | undefined;
  readonly pendingRuntimeRequest?: unknown;
  readonly hasActionableProposedPlan?: boolean | undefined;
  readonly archivedAt?: string | null | undefined;
  readonly deletedAt?: string | null | undefined;
  readonly lineage?: { readonly parentThreadId?: string | null | undefined } | undefined;
  readonly modelSelection: Selection;
};

export type WatchShell = {
  readonly threads: ReadonlyArray<WatchThread>;
  readonly projects: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly archivedAt?: string | null | undefined;
  }>;
};

type Message = {
  readonly id: string;
  readonly role: string;
  readonly text: string;
  readonly createdAt: string;
  readonly createdBy?: string | undefined;
  readonly creationSource?: string | undefined;
  readonly notification?: { readonly summary?: string | undefined } | undefined;
};

export type WatchProjection = {
  readonly thread: { readonly title: string; readonly modelSelection: Selection };
  readonly runs: ReadonlyArray<{ readonly id: string; readonly status: string }>;
  readonly runtimeRequests: ReadonlyArray<{ readonly status?: string | undefined }>;
  readonly messages: ReadonlyArray<Message>;
  readonly turnItems?:
    | ReadonlyArray<{
        readonly type: string;
        readonly runId?: string | null | undefined;
        /** Text on some tools' items, never on an error. */
        readonly failure?: { readonly message?: string | undefined } | string | undefined;
      }>
    | undefined;
};

/** The ones Stop can stop. A queued run waits for its turn, or for a person after a Stop. */
const ACTIVE = new Set(["preparing", "starting", "running"]);

function threadState(thread: WatchThread): "working" | "waiting" | "failed" | "done" {
  if (thread.pendingRuntimeRequest || thread.hasActionableProposedPlan) return "waiting";
  if (thread.activeRunId) return "working";
  return thread.status === "failed" || thread.lastError ? "failed" : "done";
}

/** One computer's projects and its newest chats. Forks and helpers are left out. */
export function watchLists(shell: WatchShell) {
  return {
    projects: shell.projects
      .filter((project) => !project.archivedAt)
      .map(({ id, title }) => ({ id, title })),
    threads: shell.threads
      .filter((t) => !t.archivedAt && !t.deletedAt && !t.lineage?.parentThreadId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, WATCH_THREADS)
      .map((thread) => ({
        id: thread.id,
        project: thread.projectId,
        title: thread.title,
        updatedAt: thread.updatedAt,
        state: threadState(thread),
        account: thread.modelSelection.instanceId,
        model: thread.modelSelection.model,
      })),
  };
}

/** How the server reports an agent that ended to the chat it works for, with ids meant for the chat's agent. */
const AGENT_ENDED =
  /^Delegated task (?:(?:"(.*)" )?\[(\w+)\](?: in child thread \S+)? \(…[^)\s]*\)|\S+ reached a terminal state)/gm;

/**
 * One message as the watch shows it. An agent's or the server's own message also has the role
 * "user", but is not the person's, so `from` names its sender. An agent's report becomes one line.
 */
function shownMessage(message: Message) {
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

export type WatchAgents = {
  readonly running: number;
  /** The watch says that the others can't be stopped from there. */
  readonly stoppable: number;
  /** Linked computers that did not answer. */
  readonly unreached: number;
};

/** One chat, with the running agents of its job when they could be counted. */
export function watchChat(id: string, projection: WatchProjection, agents?: WatchAgents) {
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
  const failure =
    state === "failed"
      ? projection.turnItems?.findLast((one) => one.type === "error" && one.runId === last?.id)
          ?.failure
      : undefined;
  const problem = typeof failure === "string" ? undefined : failure?.message;
  return {
    id,
    title: projection.thread.title,
    state,
    ...(problem ? { problem: problem.slice(0, PROBLEM_CHARS) } : {}),
    run: run?.id ?? null,
    ...(agents ? { agents } : {}),
    account: projection.thread.modelSelection.instanceId,
    model: projection.thread.modelSelection.model,
    options: projection.thread.modelSelection.options ?? [],
    messages: projection.messages
      .filter(({ role, text }) => (role === "user" || role === "assistant") && text.trim())
      .slice(-MESSAGES)
      .map(shownMessage),
  };
}

type Descriptor = { readonly id: string; readonly label: string } & (
  | { readonly type: "boolean"; readonly currentValue?: boolean | undefined }
  | {
      readonly type: "select";
      readonly currentValue?: string | undefined;
      readonly options: ReadonlyArray<{
        readonly id: string;
        readonly label: string;
        readonly isDefault?: boolean | undefined;
      }>;
      readonly promptInjectedValues?: ReadonlyArray<string> | undefined;
    }
);

export type WatchProvider = {
  readonly instanceId: string;
  readonly driver: string;
  readonly displayName?: string | undefined;
  readonly enabled: boolean;
  readonly status: string;
  readonly models?:
    | ReadonlyArray<{
        readonly slug: string;
        readonly name?: string | undefined;
        readonly isDefault?: boolean | undefined;
        readonly capabilities?:
          | { readonly optionDescriptors?: ReadonlyArray<Descriptor> | undefined }
          | null
          | undefined;
      }>
    | undefined;
  readonly apiProvider?: { readonly name: string } | undefined;
};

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
function shownOption(one: Descriptor): Shown[] {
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
export function watchAccounts(providers: ReadonlyArray<WatchProvider>) {
  return {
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
            options: (one.capabilities?.optionDescriptors ?? []).flatMap(shownOption),
          })),
        },
      ];
    }),
  };
}

const MODES = ["approval-required", "auto-accept-edits", "auto", "full-access"] as const;

export type WatchModeSettings = {
  readonly settings?:
    | {
        readonly defaultRuntimeMode?: string | undefined;
        readonly projectSettingsOverrides?:
          | Readonly<Record<string, { readonly defaultRuntimeMode?: string | undefined }>>
          | undefined;
      }
    | undefined;
  readonly managedPolicy?:
    | { readonly limits?: { readonly maxRuntimeMode?: string | undefined } | undefined }
    | undefined;
};

/** What a new chat may do without asking: the computer's own setting, as in the other apps. */
export function watchRuntimeMode({ settings, managedPolicy }: WatchModeSettings, project: string) {
  const rank = (mode: string | undefined) =>
    Math.max(0, (MODES as readonly string[]).indexOf(mode ?? ""));
  const own = settings?.projectSettingsOverrides?.[project]?.defaultRuntimeMode;
  const limit = managedPolicy?.limits?.maxRuntimeMode;
  const wanted = rank(own ?? settings?.defaultRuntimeMode);
  return MODES[limit === undefined ? wanted : Math.min(wanted, rank(limit))]!;
}

/** The model a message asks for. Without one, a chat keeps what it has. */
function selection(input: WatchInput): Selection | undefined {
  const instanceId = watchField(input, "account", WATCH_ID, true);
  const model = watchField(input, "model", MODEL, true);
  if (!instanceId || !model) return undefined;
  const { options = [] } = input;
  if (!Array.isArray(options) || options.length > 12) throw new WatchRefusal(400, "bad_request");
  return {
    instanceId,
    model,
    options: options.map((one: WatchInput) => ({
      id: watchField(one ?? {}, "id", WATCH_ID),
      value: typeof one.value === "boolean" ? one.value : watchField(one, "value", WATCH_ID),
    })),
  };
}

/**
 * What a sent message asks the computer for: a reply in a chat, or a new chat. `id` comes from the
 * watch and names the message, so sending the same one twice is harmless.
 */
export function watchMessage(input: WatchInput) {
  const id = watchField(input, "id", MESSAGE_ID);
  const { text } = input;
  if (typeof text !== "string" || !text.trim()) throw new WatchRefusal(400, "bad_request");
  const threadId = watchField(input, "thread", WATCH_ID, true);
  const modelSelection = selection(input);
  if (threadId) {
    return {
      kind: "reply" as const,
      thread: threadId,
      command: {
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
      },
    };
  }
  if (!modelSelection) throw new WatchRefusal(400, "bad_request");
  const projectId = watchField(input, "project", WATCH_ID);
  return {
    kind: "new" as const,
    thread: id,
    project: projectId,
    launch: (runtimeMode: string) => ({
      commandId: `watch:${id}`,
      creationSource: "mobile",
      threadId: id,
      projectId,
      title: text.trim().replace(/\s+/g, " ").slice(0, 80),
      generateTitle: true,
      modelSelection,
      runtimeMode,
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: { messageId: `${id}:1`, text, attachments: [] },
    }),
  };
}

/** Ends one run of a chat. */
export const watchStop = (input: WatchInput, commandId: string) => ({
  type: "run.interrupt",
  commandId,
  threadId: watchField(input, "thread", WATCH_ID),
  runId: watchField(input, "run", WATCH_ID),
});
