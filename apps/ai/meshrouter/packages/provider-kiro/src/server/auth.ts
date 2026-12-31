import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { makeTerminalSignIn } from "@meshrouter/provider-core/server/terminalSignIn";
import * as Effect from "effect/Effect";

/** An API key is used instead of the stored sign-in. */
export const kiroSignsIn = (environment: NodeJS.ProcessEnv): boolean =>
  !environment.KIRO_API_KEY?.trim();

export const makeKiroSignIn = (options: {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly enabled: boolean;
  readonly onChanged: Effect.Effect<void>;
}) =>
  kiroSignsIn(options.environment)
    ? makeTerminalSignIn({
        ...options,
        // Kiro keeps one token per computer.
        bindingKey: "kiro-login",
        methods: [{ id: "login", name: "Kiro", args: ["login"] }],
        logoutArgs: ["logout"],
      })
    : Effect.undefined;
