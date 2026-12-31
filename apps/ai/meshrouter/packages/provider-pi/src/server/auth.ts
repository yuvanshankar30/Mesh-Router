import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { makeTerminalSignIn } from "@meshrouter/provider-core/server/terminalSignIn";
import * as Effect from "effect/Effect";

export const piAgentDirectory = (environment: NodeJS.ProcessEnv, home: string): string =>
  environment.PI_CODING_AGENT_DIR?.trim() || `${home}/.pi/agent`;

export const makePiSignIn = (options: {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly home: string;
  readonly cwd: string;
  readonly enabled: boolean;
  /** Makes the folder Pi is started in. */
  readonly prepare: Effect.Effect<void>;
  readonly onChanged: Effect.Effect<void>;
}) =>
  makeTerminalSignIn({
    ...options,
    bindingKey: `pi:${piAgentDirectory(options.environment, options.home)}`,
    methods: [
      {
        id: "login",
        name: "Sign in with Pi",
        // Pi signs in and out from inside its own screen.
        description: "Type /login, then /quit.",
        args: Effect.as(options.prepare, ["--no-session"]),
      },
    ],
  });
