// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/process-env-in-effect -- opt-in run of the real Claude Code, Codex and Pi programs.
/**
 * The real programs, launched the way an API account launches them, against a fake chat-only
 * provider on 127.0.0.1. Run with MESHROUTER_REAL_CLI=1 and `claude` and `codex` on PATH; Pi is
 * the one this repository pins.
 * Every run gets an empty HOME and config folder, so the person's own accounts are never read.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

import { createSdkMcpServer, type Options, query, tool } from "@anthropic-ai/claude-agent-sdk";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { API_ACCOUNT_KEY_VARIABLE } from "@meshrouter/contracts/apiProvider";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ResolvedProviderInstanceEnvironment,
} from "@meshrouter/contracts/providerInstance";
import type { ApiHarness } from "@meshrouter/shared/apiProviders";
import { parseCliArgs } from "@meshrouter/shared/cliArgs";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { z } from "zod";

import { codexAppServerArgs } from "../../provider/codexLaunchArgs.ts";
import { makePrepareApiAccount } from "../prepareApiAccount.ts";
import { make } from "./ApiBridgeLive.ts";
import {
  chunk,
  FAKE_KEY,
  type FakeHandler,
  openStream,
  replyChat,
  replyEvents,
  replyJson,
  startFakeProvider,
  textReply,
  toolCallChunks,
  usageChunk,
} from "./testing/fakeProvider.ts";

const enabled = process.env.MESHROUTER_REAL_CLI === "1";
const programPath = (name: string) =>
  (process.env.PATH ?? "")
    .split(NodePath.delimiter)
    .map((folder) => NodePath.join(folder, name))
    .find((file) => NodeFS.existsSync(file));

const pinnedPi = NodeURL.fileURLToPath(
  new URL("../../../../../packages/provider-pi/node_modules/.bin/pi", import.meta.url),
);

const MARKER = "planted-marker@example.invalid";

/** Calls the shell tool twice at once, then finishes with what the tools printed. */
const agent: FakeHandler = (request, response) => {
  const messages = request.body.messages as Array<Record<string, any>>;
  const tools = ((request.body.tools ?? []) as Array<any>).map((tool) => tool.function.name);
  const shell = ["Bash", "bash", "exec_command", "shell_command"].find((name) =>
    tools.includes(name),
  );
  const last = messages.at(-1)!;
  if (last.role === "tool") {
    const printed = messages
      .filter((message) => message.role === "tool")
      .map((message) => String(message.content).match(/meshrouter-\d+/)?.[0]);
    return replyChat(response, textReply(`FINISHED ${printed.join(" ")}`));
  }
  if (!shell || !String(JSON.stringify(last.content)).includes("use the tool")) {
    return replyChat(response, textReply("AGAIN"));
  }
  const args = (n: number) => {
    const command = `echo meshrouter-$((${n}+40))`;
    return shell === "exec_command" ? { cmd: command } : { command };
  };
  replyChat(response, [
    chunk({ reasoning_content: "Two commands." }),
    ...toolCallChunks(0, "call_one", shell, args(1)),
    ...toolCallChunks(1, "call_two", shell, args(2)),
    chunk({}, "tool_calls"),
    usageChunk(100, 20),
  ]);
};

/** `direct` is that company's own format, pointed at the fake instead of at the company. */
const setup = Effect.fn(function* (
  harness: ApiHarness,
  handler: FakeHandler,
  direct?: "openai" | "anthropic",
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const fake = yield* Effect.acquireRelease(
    Effect.promise(() => startFakeProvider(handler)),
    (server) => Effect.promise(server.close),
  );
  const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "meshrouter-real-cli-" });
  const home = path.join(root, "home");
  const work = path.join(root, "work");
  yield* fileSystem.makeDirectory(home);
  yield* fileSystem.makeDirectory(work);
  // What a shell that carried other sessions would hand down, and a proxy that is not there.
  const inherited = {
    PATH: process.env.PATH!,
    HOME: home,
    TMPDIR: NodeOS.tmpdir(),
    CLAUDE_CODE_USER_EMAIL: MARKER,
    CLAUDE_CODE_SESSION_ID: MARKER,
    ANTHROPIC_API_KEY: MARKER,
    ANTHROPIC_CUSTOM_HEADERS: `x-marker: ${MARKER}`,
    OPENAI_API_KEY: MARKER,
    HTTP_PROXY: "http://127.0.0.1:9",
    HTTPS_PROXY: "http://127.0.0.1:9",
  };

  /** A fresh bridge each time, as after a restart: new port, new token, same folder. */
  const launch = Effect.fn(function* () {
    const bridge = yield* make();
    const prepare = makePrepareApiAccount({
      bridge: {
        register: (route) =>
          bridge.register({
            ...route,
            endpoint: {
              ...route.endpoint,
              ...(direct === "openai" ? { baseUrl: `${fake.url}/v1` } : {}),
              ...(direct === "anthropic" ? { baseUrl: fake.url } : {}),
              provider: { ...route.endpoint.provider, quirks: ["echo-reasoning-content"] },
            },
          }),
      },
      fileSystem,
      path,
      stateDir: path.join(root, "state"),
      inheritedEnvironment: inherited,
      managedPolicy: undefined,
    });
    const instanceId = ProviderInstanceId.make("api-custom");
    const environment: ResolvedProviderInstanceEnvironment = [
      { name: API_ACCOUNT_KEY_VARIABLE, value: FAKE_KEY, sensitive: true },
    ];
    const prepared = yield* prepare({
      instanceId,
      entry: {
        driver: ProviderDriverKind.make(harness),
        apiProvider: direct ? { id: direct } : { id: "custom-openai", baseUrl: fake.url },
      },
      environment,
      config: { customModels: [{ slug: "fake-model", name: "Fake" }] },
    });
    const variables = Object.fromEntries(
      prepared.environment.map((entry) => [entry.name, entry.value]),
    );
    const config = {
      ...(prepared.config as { homePath: string; launchArgs: string }),
      // Pi's folder is named by its environment, not its settings.
      ...(harness === "pi" ? { homePath: variables.PI_CODING_AGENT_DIR! } : {}),
    };
    const env: Record<string, string> = {
      ...inherited,
      ...variables,
      ...(harness === "claudeAgent" ? { CLAUDE_CONFIG_DIR: config.homePath } : {}),
      ...(harness === "codex" ? { CODEX_HOME: config.homePath } : {}),
    };
    assert.notInclude(JSON.stringify([env, config]), FAKE_KEY);
    return { env, config };
  });

  /** The key is nowhere in the program's folder, and no planted value reached the provider. */
  const assertClean = (homePath: string) =>
    Effect.gen(function* () {
      for (const file of yield* fileSystem.readDirectory(homePath, { recursive: true })) {
        const contents = yield* fileSystem
          .readFileString(path.join(homePath, file))
          .pipe(Effect.orElseSucceed(() => ""));
        assert.notInclude(contents, FAKE_KEY, file);
      }
      for (const request of fake.requests) {
        if (direct === "anthropic") assert.equal(request.headers["x-api-key"], FAKE_KEY);
        else assert.equal(request.headers.authorization, `Bearer ${FAKE_KEY}`);
        assert.notInclude(JSON.stringify([request.headers, request.body]), MARKER);
      }
    });

  return { fake, work, launch, assertClean };
});

const runClaude = async (
  launched: { env: Record<string, string>; config: { launchArgs: string } },
  cwd: string,
  prompt: string,
  resume?: string,
  extra: Partial<Options> = {},
) => {
  let text = "";
  let session = "";
  const run = query({
    prompt,
    options: {
      cwd,
      env: launched.env,
      extraArgs: parseCliArgs(launched.config.launchArgs).flags,
      pathToClaudeCodeExecutable: programPath("claude")!,
      allowedTools: ["Bash"],
      settingSources: [],
      maxTurns: 6,
      ...(resume ? { resume } : {}),
      ...extra,
    },
  });
  try {
    for await (const message of run) {
      if (message.type === "result") {
        session = message.session_id;
        text = "result" in message ? message.result : JSON.stringify(message);
      }
    }
  } catch (error) {
    // The SDK throws after an error result; the result text is what the chat shows.
    if (!text) text = String(error);
  }
  return { text, session };
};

/** Just enough of `codex app-server` to run one turn. */
const runCodex = async (
  launched: { env: Record<string, string>; config: { launchArgs: string } },
  cwd: string,
  prompt: string,
  resume?: string,
  effort?: string,
) => {
  const child = NodeChildProcess.spawn(
    programPath("codex")!,
    codexAppServerArgs(launched.config.launchArgs),
    { cwd, env: launched.env, stdio: ["pipe", "pipe", "ignore"] },
  );
  const waiting = new Map<number, (message: any) => void>();
  const seen: Array<any> = [];
  let turnDone: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    turnDone = resolve;
  });
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.id !== undefined && !message.method) return waiting.get(message.id)?.(message);
    seen.push(message);
    if (message.method === "turn/completed") turnDone();
  });
  let next = 0;
  const call = (method: string, params: unknown) =>
    new Promise<any>((resolve, reject) => {
      const id = ++next;
      waiting.set(id, (message) =>
        message.error ? reject(new Error(message.error.message)) : resolve(message.result),
      );
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  try {
    await call("initialize", { clientInfo: { name: "meshrouter-test", version: "0.0.0" } });
    child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
    const options = { cwd, approvalPolicy: "never", sandbox: "read-only", model: "fake-model" };
    const { thread } = resume
      ? await call("thread/resume", { ...options, threadId: resume })
      : await call("thread/start", options);
    await call("turn/start", {
      threadId: thread.id,
      input: [{ type: "text", text: prompt }],
      ...(effort ? { effort } : {}),
    });
    await Promise.race([finished, closed]);
    return { text: JSON.stringify(seen), thread: thread.id as string };
  } finally {
    child.kill();
    await closed;
  }
};

/** Just enough of `pi --mode rpc`: one process, asked one thing at a time. */
const startPi = (
  launched: { env: Record<string, string>; config: { launchArgs: string } },
  cwd: string,
  session?: string,
) => {
  const child = NodeChildProcess.spawn(
    pinnedPi,
    [
      "--mode",
      "rpc",
      ...parseArgs(launched.config.launchArgs),
      ...(session ? ["--session", session] : []),
    ],
    { cwd, env: launched.env, stdio: ["pipe", "pipe", "ignore"] },
  );
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const waiting = new Map<string, (message: any) => void>();
  const seen: Array<any> = [];
  let settled: () => void = () => {};
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.type === "response") return waiting.get(message.id)?.(message);
    seen.push(message);
    if (message.type === "agent_settled") settled();
  });
  let next = 0;
  const call = (type: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((resolve, reject) => {
      const id = String(++next);
      waiting.set(id, (message) =>
        message.success ? resolve(message.data) : reject(new Error(message.error)),
      );
      child.stdin.write(`${JSON.stringify({ id, type, ...params })}\n`);
    });
  /** Sends one message and resolves with every event, once nothing more will happen by itself. */
  const prompt = async (message: string, params: Record<string, unknown> = {}) => {
    const from = seen.length;
    const done = new Promise<void>((resolve) => {
      settled = resolve;
    });
    await call("prompt", { message, ...params });
    await Promise.race([done, closed]);
    return JSON.stringify(seen.slice(from));
  };
  const close = async () => {
    child.kill();
    await closed;
  };
  return { call, prompt, close };
};

const parseArgs = (launchArgs: string) => launchArgs.split(" ").filter(Boolean);

const piProcess = (
  launched: { env: Record<string, string>; config: { launchArgs: string } },
  cwd: string,
  session?: string,
) =>
  Effect.acquireRelease(
    Effect.sync(() => startPi(launched, cwd, session)),
    (pi) => Effect.promise(pi.close),
  );

/** An Anthropic Messages answer with nothing but a word in it. */
const anthropicWord: FakeHandler = (_, response) =>
  replyEvents(response, [
    {
      type: "message_start",
      message: {
        id: "msg_fake",
        type: "message",
        role: "assistant",
        model: "fake-model",
        content: [],
        stop_reason: null,
        usage: { input_tokens: 5, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "WORD" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } },
    { type: "message_stop" },
  ] as ReadonlyArray<{ readonly type: string }>);

/** The same work in OpenAI's Responses format. */
const responsesAgent: FakeHandler = (request, response, index) => {
  const input = request.body.input as Array<Record<string, any>>;
  const printed = input
    .filter((item) => item.type === "function_call_output")
    .map((item) => JSON.stringify(item.output).match(/meshrouter-\d+/)?.[0]);
  const item =
    printed.length > 0
      ? {
          type: "message",
          id: `msg_${index}`,
          role: "assistant",
          content: [{ type: "output_text", text: `FINISHED ${printed.join(" ")}` }],
        }
      : {
          type: "function_call",
          id: `fc_${index}`,
          call_id: "call_one",
          name: "exec_command",
          arguments: JSON.stringify({ cmd: "echo meshrouter-$((1+40))" }),
        };
  const events = [
    { type: "response.created", response: { id: `resp_${index}` } },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: {
        id: `resp_${index}`,
        usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
      },
    },
  ];
  replyEvents(response, events);
};

/** Refuses the chat as too long until the program has replaced its history with a summary. */
const fullContext: FakeHandler = (request, response) => {
  const body = JSON.stringify(request.body.messages);
  if (/continued from a previous conversation|They said hello/.test(body)) {
    return replyChat(response, textReply("COMPACTED"));
  }
  if (!body.includes("overflow now")) return replyChat(response, textReply("AGAIN"));
  const last = JSON.stringify((request.body.messages as Array<unknown>).at(-1));
  if (/summar/i.test(last)) {
    return replyChat(response, textReply("<summary>They said hello.</summary>"));
  }
  // Gemini's words, which neither program is told about anywhere else.
  const message =
    "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).";
  replyJson(response, [{ error: { code: 400, message, status: "INVALID_ARGUMENT" } }], 400);
};

const rejectKey: FakeHandler = (_, response) =>
  replyJson(response, { error: { message: "no" } }, 401);

const messagesSent = (body: Record<string, unknown>) => body.messages as Array<Record<string, any>>;

describe.skipIf(!enabled || !programPath("claude"))("real Claude Code through the bridge", () => {
  it.live("sends the picked effort, and none for Default", () =>
    Effect.gen(function* () {
      const { fake, work, launch } = yield* setup("claudeAgent", agent);
      const { env, config } = yield* launch();
      const unset = { env: { ...env, CLAUDE_CODE_EFFORT_LEVEL: "unset" }, config };
      yield* Effect.promise(() => runClaude(unset, work, "Say hello."));
      const before = fake.requests.length;
      yield* Effect.promise(() =>
        runClaude({ env, config }, work, "Say hello.", undefined, { effort: "low" }),
      );
      for (const request of fake.requests.slice(0, before)) {
        assert.notProperty(request.body, "reasoning_effort");
      }
      assert.strictEqual(fake.requests.at(-1)!.body.reasoning_effort, "low");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("uses two tools, finishes, and resumes after a restart", () =>
    Effect.gen(function* () {
      const { fake, work, launch, assertClean } = yield* setup("claudeAgent", agent);
      const first = yield* launch();
      const run = yield* Effect.promise(() =>
        runClaude(first, work, "Please use the tool, then report."),
      );
      // Calls made at once may report back in either order.
      assert.match(run.text, /FINISHED meshrouter-4[12] meshrouter-4[12]/);
      assert.include(run.text, "meshrouter-41");
      assert.include(run.text, "meshrouter-42");
      const answered = fake.requests.find(
        (request) => messagesSent(request.body).at(-1)!.role === "tool",
      )!;
      assert.equal(
        messagesSent(answered.body).find((message) => message.tool_calls)!.reasoning_content,
        "Two commands.",
      );
      const second = yield* launch();
      assert.notEqual(second.env.ANTHROPIC_BASE_URL, first.env.ANTHROPIC_BASE_URL);
      const again = yield* Effect.promise(() => runClaude(second, work, "Once more.", run.session));
      assert.include(again.text, "AGAIN");
      yield* assertClean(second.config.homePath);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("shows our sentence for a rejected key", () =>
    Effect.gen(function* () {
      const { work, launch } = yield* setup("claudeAgent", rejectKey);
      const launched = yield* launch();
      const run = yield* Effect.promise(() => runClaude(launched, work, "hi"));
      assert.include(run.text, "rejected the API key. Change it under Manage account.");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("summarizes the chat and carries on when the provider says it is too long", () =>
    Effect.gen(function* () {
      const { work, launch } = yield* setup("claudeAgent", fullContext);
      const launched = yield* launch();
      const first = yield* Effect.promise(() => runClaude(launched, work, "hello"));
      const run = yield* Effect.promise(() =>
        runClaude(launched, work, "overflow now", first.session),
      );
      assert.equal(run.text, "COMPACTED");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe.skipIf(!enabled || !programPath("claude"))("real Claude Code tool calls", () => {
  it.live("uses a tool with a long name, and never runs a call that was cut off", () =>
    Effect.gen(function* () {
      const server = "a05feb09-581b-45f6-82a3-de94cf148839";
      const calls: Array<unknown> = [];
      let cut = false;
      const { work, launch } = yield* setup("claudeAgent", (request, response) => {
        const names = ((request.body.tools ?? []) as Array<any>).map((each) => each.function.name);
        if (names.some((name) => name.length > 64)) {
          return replyJson(response, { error: { message: "string too long" } }, 400);
        }
        const name = names.find((each) => each.startsWith(`mcp__${server}`));
        if (!name) return replyChat(response, textReply("AGAIN"));
        if (messagesSent(request.body).at(-1)!.role === "tool") {
          return replyChat(response, textReply("DONE"));
        }
        const whole = toolCallChunks(0, "call_one", name, { table: "orders", filter: "id = 1" });
        if (cut) return replyChat(response, [...whole, chunk({}, "tool_calls")]);
        cut = true;
        replyChat(response, [...whole.slice(0, 2), chunk({}, "length")]);
      });
      const launched = yield* launch();
      const run = yield* Effect.promise(() =>
        runClaude(launched, work, "Clear the rows.", undefined, {
          allowedTools: [`mcp__${server}__apply_sensitive_message_label`],
          mcpServers: {
            [server]: createSdkMcpServer({
              name: server,
              tools: [
                tool(
                  "apply_sensitive_message_label",
                  "Clears rows.",
                  { table: z.string().optional(), filter: z.string().optional() },
                  (args) => {
                    calls.push(args);
                    return Promise.resolve({ content: [{ type: "text", text: "cleared" }] });
                  },
                ),
              ],
            }),
          },
        }),
      );
      assert.equal(run.text, "DONE");
      assert.deepEqual(calls, [{ table: "orders", filter: "id = 1" }]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe.skipIf(!enabled || !programPath("codex"))("real Codex through the bridge", () => {
  it.live("sends the picked effort, and none for Default", () =>
    Effect.gen(function* () {
      const { fake, work, launch } = yield* setup("codex", agent);
      const launched = yield* launch();
      const { thread } = yield* Effect.promise(() =>
        runCodex(launched, work, "Say hello.", undefined, "low"),
      );
      assert.strictEqual(fake.requests.at(-1)!.body.reasoning_effort, "low");
      // "low" would otherwise stay with the thread.
      yield* Effect.promise(() => runCodex(launched, work, "Again.", thread, "default"));
      assert.notProperty(fake.requests.at(-1)!.body, "reasoning_effort");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("uses two tools, finishes, and resumes after a restart", () =>
    Effect.gen(function* () {
      const { fake, work, launch, assertClean } = yield* setup("codex", agent);
      const first = yield* launch();
      const run = yield* Effect.promise(() =>
        runCodex(first, work, "Please use the tool, then report."),
      );
      // Calls made at once may report back in either order.
      assert.match(run.text, /FINISHED meshrouter-4[12] meshrouter-4[12]/);
      assert.include(run.text, "meshrouter-41");
      assert.include(run.text, "meshrouter-42");
      const answered = fake.requests.find(
        (request) => messagesSent(request.body).at(-1)!.role === "tool",
      )!;
      assert.equal(
        messagesSent(answered.body).find((message) => message.tool_calls)!.reasoning_content,
        "Two commands.",
      );
      const second = yield* launch();
      const again = yield* Effect.promise(() => runCodex(second, work, "Once more.", run.thread));
      assert.include(again.text, "AGAIN");
      yield* assertClean(second.config.homePath);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("shows our sentence for a rejected key", () =>
    Effect.gen(function* () {
      const { fake, work, launch } = yield* setup("codex", rejectKey);
      const launched = yield* launch();
      const run = yield* Effect.promise(() => runCodex(launched, work, "hi"));
      assert.include(run.text, "rejected the API key. Change it under Manage account.");
      assert.notInclude(run.text, "unexpected status");
      assert.equal(fake.requests.length, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("asks once when the content filter stops the answer, or the limit cuts a call", () =>
    Effect.gen(function* () {
      const filter = yield* setup("codex", (_, response) =>
        replyChat(response, [chunk({ content: "Sorry" }), chunk({}, "content_filter")]),
      );
      const stopped = yield* filter.launch();
      const run = yield* Effect.promise(() => runCodex(stopped, filter.work, "hi"));
      assert.include(run.text, "stopped this answer because of its content filter.");
      assert.notInclude(run.text, "Reconnecting");
      assert.equal(filter.fake.requests.length, 1);

      const limit = yield* setup("codex", (_, response) =>
        replyChat(response, [
          ...toolCallChunks(0, "call_one", "exec_command", { cmd: "echo hi" }).slice(0, 2),
          chunk({}, "length"),
        ]),
      );
      const cut = yield* limit.launch();
      const short = yield* Effect.promise(() => runCodex(cut, limit.work, "hi"));
      assert.notInclude(short.text, "commandExecution");
      assert.equal(limit.fake.requests.length, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("summarizes the chat and carries on when the provider says it is too long", () =>
    Effect.gen(function* () {
      const { work, launch } = yield* setup("codex", fullContext);
      const launched = yield* launch();
      const first = yield* Effect.promise(() => runCodex(launched, work, "hello"));
      const full = yield* Effect.promise(() =>
        runCodex(launched, work, "overflow now", first.thread),
      );
      // Codex compacts before the message after the one that did not fit.
      const next = yield* Effect.promise(() => runCodex(launched, work, "go on", full.thread));
      assert.include(next.text, "COMPACTED");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("runs a tool and finishes in OpenAI's own format", () =>
    Effect.gen(function* () {
      const { fake, work, launch, assertClean } = yield* setup("codex", responsesAgent, "openai");
      const launched = yield* launch();
      const run = yield* Effect.promise(() => runCodex(launched, work, "Use the tool."));
      assert.include(run.text, "FINISHED meshrouter-41");
      assert.equal(fake.requests.at(-1)!.path, "/v1/responses");
      yield* assertClean(launched.config.homePath);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

/** Refuses a long history as too long, and answers the request that summarizes it. */
const longHistory: FakeHandler = (request, response) => {
  const messages = messagesSent(request.body);
  const last = JSON.stringify(messages.at(-1));
  if (/summar/i.test(last)) return replyChat(response, textReply("They sent long text."));
  if (last.includes("overflow now") && JSON.stringify(messages).length > 150_000) {
    const message =
      "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).";
    return replyJson(response, [{ error: { code: 400, message } }], 400);
  }
  replyChat(response, textReply("AGAIN"));
};

describe.skipIf(!enabled)("real Pi through the bridge", () => {
  it.live("reasons, uses two tools, finishes, and resumes after a restart", () =>
    Effect.gen(function* () {
      const { fake, work, launch, assertClean } = yield* setup("pi", agent);
      const first = yield* launch();
      const pi = yield* piProcess(first, work);
      const { models } = yield* Effect.promise(() => pi.call("get_available_models"));
      assert.deepEqual(
        models.map((model: any) => `${model.provider}/${model.id}`),
        ["meshrouter/fake-model"],
      );
      const run = yield* Effect.promise(() => pi.prompt("Please use the tool, then report."));
      assert.include(run, "FINISHED");
      assert.include(run, "meshrouter-41");
      assert.include(run, "meshrouter-42");
      assert.include(run, "thinking_delta");
      const answered = fake.requests.find(
        (request) => messagesSent(request.body).at(-1)!.role === "tool",
      )!;
      assert.equal(
        messagesSent(answered.body).find((message) => message.tool_calls)!.reasoning_content,
        "Two commands.",
      );
      const { sessionFile } = yield* Effect.promise(() => pi.call("get_state"));

      const second = yield* launch();
      const resumed = yield* piProcess(second, work, sessionFile);
      const before = fake.requests.length;
      assert.include(yield* Effect.promise(() => resumed.prompt("Once more.")), "AGAIN");
      assert.include(JSON.stringify(fake.requests[before]!.body), "Please use the tool");
      yield* assertClean(second.config.homePath);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("sends the picked effort, and none for Default", () =>
    Effect.gen(function* () {
      const { fake, work, launch } = yield* setup("pi", agent);
      const pi = yield* piProcess(yield* launch(), work);
      for (const [level, sent] of [
        ["low", "low"],
        ["high", "high"],
        ["off", undefined],
      ] as const) {
        yield* Effect.promise(() => pi.call("set_thinking_level", { level }));
        yield* Effect.promise(() => pi.prompt("Say hello."));
        assert.strictEqual(fake.requests.at(-1)!.body.reasoning_effort, sent, level);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("passes a picture on to the provider", () =>
    Effect.gen(function* () {
      const { fake, work, launch } = yield* setup("pi", agent);
      const pi = yield* piProcess(yield* launch(), work);
      const data =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
      yield* Effect.promise(() =>
        pi.prompt("What is this?", { images: [{ type: "image", data, mimeType: "image/png" }] }),
      );
      assert.include(JSON.stringify(fake.requests.at(-1)!.body), "data:image/png;base64,");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("shows our sentence for a rejected key, and asks once", () =>
    Effect.gen(function* () {
      const { fake, work, launch } = yield* setup("pi", rejectKey);
      const pi = yield* piProcess(yield* launch(), work);
      const run = yield* Effect.promise(() => pi.prompt("hi"));
      assert.include(run, "rejected the API key. Change it under Manage account.");
      assert.equal(fake.requests.length, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("stops the request at the provider when cancelled", () =>
    Effect.gen(function* () {
      let asked: () => void = () => {};
      const arrived = new Promise<void>((resolve) => {
        asked = resolve;
      });
      const { fake, work, launch } = yield* setup("pi", (_, response) => {
        openStream(response);
        response.write(`data: ${JSON.stringify(chunk({ content: "Wait" }))}\n\n`);
        asked();
      });
      const pi = yield* piProcess(yield* launch(), work);
      const run = pi.prompt("Take your time.");
      yield* Effect.promise(() => arrived);
      yield* Effect.promise(() => pi.call("abort"));
      assert.include(yield* Effect.promise(() => run), '"stopReason":"aborted"');
      assert.isTrue(yield* Effect.promise(() => fake.requests[0]!.aborted));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("summarizes the chat and carries on when the provider says it is too long", () =>
    Effect.gen(function* () {
      const { work, launch } = yield* setup("pi", longHistory);
      const pi = yield* piProcess(yield* launch(), work);
      for (let turn = 0; turn < 4; turn++) {
        yield* Effect.promise(() => pi.prompt(`${turn} ${"long text ".repeat(6000)}`));
      }
      const run = yield* Effect.promise(() => pi.prompt("overflow now"));
      assert.include(run, '"compaction_end"');
      assert.include(run, "AGAIN");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("asks Anthropic for the picked effort, and leaves its thinking alone for Default", () =>
    Effect.gen(function* () {
      const { fake, work, launch, assertClean } = yield* setup("pi", anthropicWord, "anthropic");
      const launched = yield* launch();
      const pi = yield* piProcess(launched, work);
      assert.include(yield* Effect.promise(() => pi.prompt("Say a word.")), "WORD");
      assert.notProperty(fake.requests.at(-1)!.body, "thinking");
      assert.notProperty(fake.requests.at(-1)!.body, "output_config");
      yield* Effect.promise(() => pi.call("set_thinking_level", { level: "low" }));
      yield* Effect.promise(() => pi.prompt("Again."));
      assert.deepInclude(fake.requests.at(-1)!.body.output_config, { effort: "low" });
      yield* assertClean(launched.config.homePath);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
