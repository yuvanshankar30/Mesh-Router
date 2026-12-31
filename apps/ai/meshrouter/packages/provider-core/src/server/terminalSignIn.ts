import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { type ProviderAuthMethod, ProviderSetupError } from "@meshrouter/contracts/providerSetup";
import { graphemePrefix } from "@meshrouter/shared/graphemes";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import * as PtyAdapter from "@meshrouter/shared/PtyAdapter";
import { resolveSpawnCommand } from "@meshrouter/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as NodeUtil from "node:util";

import * as ProviderAuthFlow from "./providerAuthFlow.ts";

const MAX_ERROR_MESSAGE_LENGTH = 500;
const MAX_LOGIN_OUTPUT_LINES = 5;

/** A fixed detail followed by a bounded reason. */
export const appendSignInDetail = (detail: string, reason: string): string => {
  let message = reason.trim();
  if (message.length > MAX_ERROR_MESSAGE_LENGTH) {
    message = `${graphemePrefix(message, MAX_ERROR_MESSAGE_LENGTH).trimEnd()}…`;
  }
  if (message.length === 0) return detail;
  const trimmed = detail.trimEnd();
  const prefix = trimmed.endsWith(".") ? `${trimmed} ` : `${trimmed}. `;
  return `${prefix}${message}`;
};

const lastPrintedLines = (output: string): string => {
  const lines = NodeUtil.stripVTControlCharacters(output)
    .split("\n")
    .map((line) => line.trimEnd())
    // A carriage return inside a line redraws it, so only the text after the last one is visible.
    .map((line) => line.slice(line.lastIndexOf("\r") + 1).trim())
    .filter((line) => line.length > 0)
    .slice(-MAX_LOGIN_OUTPUT_LINES)
    .join(" ");
  if (lines.length <= MAX_ERROR_MESSAGE_LENGTH) return lines;
  let tail = lines.slice(-(MAX_ERROR_MESSAGE_LENGTH - 1));
  const firstCodeUnit = tail.charCodeAt(0);
  if (firstCodeUnit >= 0xdc00 && firstCodeUnit <= 0xdfff) {
    tail = tail.slice(1);
  }
  return `…${tail.trimStart()}`;
};

/**
 * Runs a login command in a terminal the person types into, until it exits. A failing command
 * fails with the last lines it printed.
 */
export const runSignInTerminal = Effect.fnUntraced(function* (input: {
  readonly pty: PtyAdapter.PtyAdapter["Service"];
  readonly instanceId: ProviderInstanceId;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly commandLine?: string | undefined;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly context: ProviderAuthFlow.ProviderAuthFlowContext;
}) {
  const { context } = input;
  const failure = (operation: string, detail: string, cause?: unknown) =>
    new ProviderSetupError({ instanceId: input.instanceId, operation, detail, cause });
  const exited = yield* Deferred.make<number>();
  const output = yield* Queue.sliding<string>(64);
  const process = yield* input.pty
    .spawn({
      shell: input.command,
      args: [...input.args],
      ...(input.commandLine === undefined ? {} : { commandLine: input.commandLine }),
      cwd: input.cwd,
      cols: 80,
      rows: 24,
      env: input.env,
    })
    .pipe(
      Effect.mapError((cause) =>
        failure("start", "Could not open the provider sign-in terminal.", cause),
      ),
    );
  // Kept in the callback so output that arrives just before exit is not lost to the reader.
  let printed = "";
  const detachData = process.onData((data) => {
    printed = (printed + data).slice(-4_096);
    Queue.offerUnsafe(output, data.slice(-16_384));
  });
  const detachExit = process.onExit(({ exitCode }) => {
    Deferred.doneUnsafe(exited, Effect.succeed(exitCode));
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      detachData();
      detachExit();
      try {
        process.kill();
      } catch {}
    }),
  );
  let transcript = "";
  let outputOffset = 0;
  const update = () =>
    context.setInteraction(
      { type: "terminal", id: "terminal", output: transcript, outputOffset },
      (response) =>
        response.type === "terminal"
          ? Effect.try({
              try: () => {
                if (response.size) process.resize(response.size.cols, response.size.rows);
                if (response.data)
                  process.write(PtyAdapter.ptyInput(response.data, response.binary));
              },
              catch: () =>
                failure("respond", "The provider sign-in terminal is no longer available."),
            })
          : Effect.void,
    );
  yield* update();
  yield* Queue.take(output).pipe(
    Effect.flatMap((data) => {
      outputOffset += data.length;
      transcript = (transcript + data).slice(-16_384);
      return update();
    }),
    Effect.forever,
    Effect.forkScoped,
  );
  if ((yield* Deferred.await(exited)) !== 0)
    return yield* new ProviderSetupError({
      instanceId: input.instanceId,
      operation: "start",
      detail: appendSignInDetail(
        "The provider login command did not finish successfully.",
        lastPrintedLines(printed),
      ),
    });
});

export interface TerminalSignInMethod {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** The program's arguments. An effect where they depend on the installed version. */
  readonly args: ReadonlyArray<string> | Effect.Effect<ReadonlyArray<string>>;
  /** It removes a sign-in, so its end is not reported as one. */
  readonly signsOut?: boolean;
}

/**
 * Sign-in for a program whose login runs in a terminal. Undefined where the server has no
 * terminal to run it in.
 */
export const makeTerminalSignIn = Effect.fn("makeTerminalSignIn")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  /** Names the stored login, so instances that share it are signed in and out together. */
  readonly bindingKey: string;
  readonly methods: ReadonlyArray<TerminalSignInMethod>;
  readonly binaryPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly enabled: boolean;
  readonly logoutArgs?: ReadonlyArray<string>;
  /** Runs after a sign-in or sign-out, to drop cached servers and check the account again. */
  readonly onChanged: Effect.Effect<void>;
  /** Whether the program says it holds no sign-in, for one that can exit 0 without saving any. */
  readonly hasNoSignIn?: Effect.Effect<boolean>;
}) {
  const pty = yield* Effect.serviceOption(PtyAdapter.PtyAdapter);
  if (Option.isNone(pty)) return undefined;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const failure = (operation: string, detail: string, cause?: unknown) =>
    new ProviderSetupError({ instanceId: options.instanceId, operation, detail, cause });
  const resolve = (args: ReadonlyArray<string>) =>
    resolveSpawnCommand(options.binaryPath, args, { env: options.environment });
  const methods: ReadonlyArray<ProviderAuthMethod> = options.methods.map((method) => ({
    id: method.id,
    name: method.name,
    description: method.description ?? null,
    type: "terminal",
  }));

  const logout = Effect.gen(function* () {
    if (options.logoutArgs === undefined)
      return yield* failure("logout", "Sign out in this provider's own program.");
    const spawn = yield* resolve(options.logoutArgs);
    const exitCode = yield* spawner
      .exitCode(
        ChildProcess.make(spawn.command, spawn.args, {
          cwd: options.cwd,
          env: options.environment,
          extendEnv: false,
          shell: spawn.shell,
        }),
      )
      .pipe(
        Effect.timeout("60 seconds"),
        Effect.mapError((cause) => failure("logout", "Could not sign out.", cause)),
      );
    if (exitCode !== 0) return yield* failure("logout", "Could not sign out.");
    yield* options.onChanged;
  });

  return yield* ProviderAuthFlow.make({
    instanceId: options.instanceId,
    credentialBinding: { owner: "provider", key: options.bindingKey },
    methods: Effect.succeed(methods),
    authenticate: Effect.fnUntraced(function* (methodId, context) {
      if (!options.enabled)
        return yield* failure("start", "Enable this provider before signing in.");
      const method = options.methods.find((entry) => entry.id === methodId);
      if (method === undefined)
        return yield* failure("start", "This sign-in method is not available.");
      const args = Effect.isEffect(method.args) ? yield* method.args : method.args;
      const spawn = yield* resolve(args);
      yield* runSignInTerminal({
        pty: pty.value,
        instanceId: options.instanceId,
        // A Windows .cmd shim runs only through the command processor, which reads the line as
        // Node's `shell` option writes it. Passed as arguments, the pty would quote it again.
        ...(spawn.shell
          ? {
              command: (yield* HostProcess.Environment).ComSpec ?? "cmd.exe",
              args: [],
              commandLine: `/d /s /c "${spawn.command}"`,
            }
          : { command: spawn.command, args: spawn.args }),
        cwd: options.cwd,
        env: options.environment,
        context,
      }).pipe(
        Effect.scoped,
        // A failed or cancelled login may still have changed the stored sign-in.
        Effect.ensuring(options.onChanged),
      );
      if (method.signsOut || (options.hasNoSignIn && (yield* options.hasNoSignIn)))
        return "signedOut" as const;
    }),
    logout,
  });
});

/** Whether this server can run a login in a terminal at all. */
export const hasSignInTerminal = Effect.serviceOption(PtyAdapter.PtyAdapter).pipe(
  Effect.map(Option.isSome),
);

/** Tells clients whether this provider signs in here, and whether it can sign out again. */
export const withSignInSetup = <
  P extends { readonly auth: { readonly status: string }; readonly setup?: unknown },
>(
  provider: P,
  {
    canAuthenticate,
    canLogout = false,
  }: { readonly canAuthenticate: boolean; readonly canLogout?: boolean },
): P => ({
  ...provider,
  auth: { ...provider.auth, canLogout: canAuthenticate && canLogout },
  setup: { canAuthenticate, canInstall: false },
});
