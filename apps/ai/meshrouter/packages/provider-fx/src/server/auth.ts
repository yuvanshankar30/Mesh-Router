import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { makeTerminalSignIn } from "@meshrouter/provider-core/server/terminalSignIn";
import * as Effect from "effect/Effect";

export const FX_SIGN_IN_METHODS = [
  { id: "login", name: "Choose in fx", args: ["login"] },
  { id: "google", name: "Google", args: ["login", "google"] },
  { id: "codex", name: "ChatGPT", args: ["login", "codex"] },
  { id: "grok", name: "Grok", args: ["login", "grok"] },
];

/** An AI Gateway key is used instead of any stored sign-in. */
export const fxSignsIn = (environment: NodeJS.ProcessEnv): boolean =>
  !environment.AI_GATEWAY_API_KEY?.trim();

export const makeFxSignIn = (options: {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly enabled: boolean;
  readonly onChanged: Effect.Effect<void>;
}) =>
  fxSignsIn(options.environment)
    ? makeTerminalSignIn({ ...options, bindingKey: "fx-login", methods: FX_SIGN_IN_METHODS })
    : Effect.undefined;
