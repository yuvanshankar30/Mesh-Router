// oxlint-disable-next-line effecttsgo/node-builtin-import -- a real child process stands in for a vendor's login program.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ProviderAuthState } from "@meshrouter/contracts/providerSetup";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as PtyAdapter from "@meshrouter/shared/PtyAdapter";
import { SpawnExecutableResolution } from "@meshrouter/shared/shell";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import { isProviderAccountFolder, inheritedProviderCredentialNames } from "./accountFolder.ts";
import type { ProviderAuthController } from "./auth.ts";
import { makeTerminalSignIn } from "./terminalSignIn.ts";

// Prints a prompt, waits for one line, and exits with 0 only for the word "ok".
const LOGIN_PROGRAM = `
process.stdout.write("account " + process.env.ACCOUNT_HOME + " code? ");
process.stdin.once("data", (data) => {
  const code = String(data).trim();
  process.stdout.write("\\ngot " + code + "\\n");
  if (code !== "ok") console.log("The code was refused.");
  process.exit(code === "ok" ? 0 : 3);
});
`;

const makePty = () => {
  const sizes: Array<[number, number]> = [];
  const spawns: Array<PtyAdapter.PtySpawnInput> = [];
  let killed = 0;
  const adapter: PtyAdapter.PtyAdapter["Service"] = {
    spawn: (input) =>
      Effect.sync(() => {
        spawns.push(input);
        const child = NodeChildProcess.spawn(input.shell, input.args ?? [], {
          cwd: input.cwd,
          env: input.env,
          stdio: "pipe",
        });
        return {
          pid: child.pid ?? 0,
          write: (data) => void child.stdin.write(data),
          resize: (cols, rows) => void sizes.push([cols, rows]),
          kill: () => {
            killed += 1;
            child.kill();
          },
          onData: (callback) => {
            const listener = (data: unknown) => callback(String(data));
            child.stdout.on("data", listener);
            return () => void child.stdout.off("data", listener);
          },
          onExit: (callback) => {
            const listener = (code: number | null) =>
              callback({ exitCode: code ?? 1, signal: null });
            child.on("close", listener);
            return () => void child.off("close", listener);
          },
        };
      }),
  };
  return { adapter, sizes, spawns, killed: () => killed };
};

const waitFor = (controller: ProviderAuthController, done: (state: ProviderAuthState) => boolean) =>
  controller.subscribe("owner").pipe(
    Stream.filter(done),
    Stream.runHead,
    Effect.map((state) => (state._tag === "Some" ? state.value : assert.fail("no state"))),
  );

const terminalOutput = (state: ProviderAuthState) =>
  state.interaction?.type === "terminal" ? state.interaction.output : "";

const start = Effect.fnUntraced(function* () {
  const pty = makePty();
  let changed = 0;
  const controller = yield* makeTerminalSignIn({
    instanceId: ProviderInstanceId.make("pi_work"),
    bindingKey: "pi:/tmp/work",
    methods: [{ id: "login", name: "Sign in", args: ["-e", LOGIN_PROGRAM] }],
    binaryPath: process.execPath,
    environment: { ...process.env, ACCOUNT_HOME: "/accounts/work" },
    cwd: process.cwd(),
    enabled: true,
    onChanged: Effect.sync(() => void (changed += 1)),
  }).pipe(Effect.provideService(PtyAdapter.PtyAdapter, pty.adapter));
  assert.ok(controller);
  yield* controller.start("owner", Effect.void, "login");
  const waiting = yield* waitFor(controller, (state) => terminalOutput(state).includes("code?"));
  const respond = (input: { data: string; size?: { cols: number; rows: number } }) =>
    controller.respond!("owner", {
      instanceId: ProviderInstanceId.make("pi_work"),
      flowId: waiting.flowId!,
      interactionId: "terminal",
      response: { type: "terminal", ...input },
    });
  return { controller, pty, waiting, respond, changed: () => changed };
});

const layer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

it.layer(layer)("terminal sign-in", (it) => {
  it.effect("runs the login with the account's environment and passes typing through", () =>
    Effect.gen(function* () {
      const { controller, pty, waiting, respond, changed } = yield* start();
      assert.include(terminalOutput(waiting), "account /accounts/work");
      assert.strictEqual(controller.credentialBinding?.key, "pi:/tmp/work");
      yield* respond({ data: "", size: { cols: 40, rows: 10 } });
      yield* respond({ data: "ok\n" });
      const done = yield* waitFor(
        controller,
        (state) => state.phase === "succeeded" || state.phase === "failed",
      );
      assert.strictEqual(done.phase, "succeeded");
      assert.deepStrictEqual(pty.sizes, [[40, 10]]);
      assert.strictEqual(changed(), 1);
    }).pipe(Effect.scoped),
  );

  it.effect("says what a failed login printed last", () =>
    Effect.gen(function* () {
      const { controller, respond } = yield* start();
      yield* respond({ data: "nope\n" });
      const done = yield* waitFor(controller, (state) => state.phase === "failed");
      assert.include(done.message, "did not finish successfully");
      assert.include(done.message, "The code was refused.");
    }).pipe(Effect.scoped),
  );

  it.effect("kills the program when the sign-in is cancelled", () =>
    Effect.gen(function* () {
      const { controller, pty, waiting } = yield* start();
      const cancelled = yield* controller.cancel("owner", waiting.flowId!);
      assert.strictEqual(cancelled.phase, "cancelled");
      assert.strictEqual(pty.killed(), 1);
    }).pipe(Effect.scoped),
  );

  it.effect("hands a Windows .cmd login to the command processor as one line", () =>
    Effect.gen(function* () {
      const spawns: Array<PtyAdapter.PtySpawnInput> = [];
      const commands: Array<ChildProcess.Command> = [];
      const controller = yield* makeTerminalSignIn({
        instanceId: ProviderInstanceId.make("opencode_work"),
        bindingKey: "opencode",
        methods: [{ id: "login", name: "Sign in", args: ["auth", "login"] }],
        binaryPath: "opencode",
        environment: {},
        cwd: process.cwd(),
        enabled: true,
        logoutArgs: ["auth", "logout"],
        onChanged: Effect.void,
      }).pipe(
        Effect.provideService(PtyAdapter.PtyAdapter, {
          spawn: (input) =>
            Effect.sync(() => {
              spawns.push(input);
              return {
                pid: 1,
                write: () => {},
                resize: () => {},
                kill: () => {},
                onData: () => () => {},
                onExit: (callback) => {
                  callback({ exitCode: 0, signal: null });
                  return () => {};
                },
              };
            }),
        }),
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) =>
            Effect.sync(() => {
              commands.push(command);
              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(1),
                exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
                exitStatus: Effect.succeed({
                  _tag: "Exited",
                  code: ChildProcessSpawner.ExitCode(0),
                }),
                isRunning: Effect.succeed(false),
                kill: () => Effect.void,
                unref: Effect.succeed(Effect.void),
                stdin: Sink.drain,
                stdout: Stream.empty,
                stderr: Stream.empty,
                all: Stream.empty,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
              });
            }),
          ),
        ),
      );
      assert.ok(controller);
      yield* controller.start("owner", Effect.void, "login");
      yield* waitFor(controller, (state) => state.phase === "succeeded");
      const line = '^"C:\\Users\\a\\npm\\opencode.cmd^" ^"auth^" ^"login^"';
      assert.strictEqual(spawns[0]?.shell, "C:\\Windows\\cmd.exe");
      assert.deepStrictEqual(spawns[0]?.args, []);
      assert.strictEqual(spawns[0]?.commandLine, `/d /s /c "${line}"`);

      yield* controller.logout(Effect.void);
      const logout = commands[0] as ChildProcess.StandardCommand;
      assert.strictEqual(logout.options.shell, true);
      assert.deepStrictEqual(logout.args, []);
      assert.include(logout.command, '^"logout^"');
    }).pipe(
      Effect.scoped,
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, { ComSpec: "C:\\Windows\\cmd.exe" }),
      Effect.provideService(SpawnExecutableResolution, () => "C:\\Users\\a\\npm\\opencode.cmd"),
    ),
  );

  it.effect("is not offered without a terminal", () =>
    Effect.gen(function* () {
      const controller = yield* makeTerminalSignIn({
        instanceId: ProviderInstanceId.make("pi_work"),
        bindingKey: "pi",
        methods: [],
        binaryPath: "pi",
        environment: {},
        cwd: process.cwd(),
        enabled: true,
        onChanged: Effect.void,
      });
      assert.isUndefined(controller);
    }).pipe(Effect.scoped),
  );

  it.effect("drops inherited credentials only for a folder the server made", () =>
    Effect.sync(() => {
      const folder = "/state/provider-accounts/claudeAgent/3f2504e0-4f89-41d3-9a0c-0305e82c3301";
      assert.isTrue(isProviderAccountFolder(folder));
      assert.isFalse(isProviderAccountFolder("/home/me/.claude"));
      assert.deepStrictEqual(
        inheritedProviderCredentialNames("claudeAgent", folder, [
          { name: "ANTHROPIC_API_KEY", value: "fake", sensitive: false },
        ]),
        ["ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"],
      );
      assert.deepStrictEqual(
        inheritedProviderCredentialNames("claudeAgent", "/home/me/.claude", []),
        [],
      );
    }),
  );
});
