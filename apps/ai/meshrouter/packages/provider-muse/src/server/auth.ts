import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { makeTerminalSignIn } from "@meshrouter/provider-core/server/terminalSignIn";
import * as Effect from "effect/Effect";

/** An API key on the instance is used instead of the stored sign-in. */
export const museSignsIn = (environment: NodeJS.ProcessEnv): boolean =>
  !environment.META_API_KEY?.trim();

export const makeMuseSignIn = (options: {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly enabled: boolean;
  readonly onChanged: Effect.Effect<void>;
}) =>
  museSignsIn(options.environment)
    ? makeTerminalSignIn({
        ...options,
        bindingKey: "muse-login",
        methods: [{ id: "login", name: "Muse Code", args: ["login"] }],
      })
    : Effect.undefined;
