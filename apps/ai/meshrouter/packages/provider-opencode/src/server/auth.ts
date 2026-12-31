import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { isProviderAccountFolder } from "@meshrouter/provider-core/server/accountFolder";
import {
  makeTerminalSignIn,
  type TerminalSignInMethod,
} from "@meshrouter/provider-core/server/terminalSignIn";
import * as Effect from "effect/Effect";

const PROVIDERS = [
  { id: "opencode", name: "OpenCode Zen" },
  { id: "github-copilot", name: "GitHub Copilot" },
  { id: "openai", name: "OpenAI" },
  { id: "anthropic", name: "Anthropic API key" },
] as const;

/** OpenCode keeps every upstream sign-in under its data home. */
export const openCodeDataHome = (environment: NodeJS.ProcessEnv, home: string): string =>
  environment.XDG_DATA_HOME?.trim() || `${home}/.local/share`;

export const openCodeSignInMethods = (
  generation: Effect.Effect<"v1" | "v2">,
): ReadonlyArray<TerminalSignInMethod> => [
  ...PROVIDERS.map(({ id, name }) => ({
    id,
    name,
    args: Effect.map(generation, (value) =>
      value === "v2" ? ["auth", "login", id] : ["auth", "login", "--provider", id],
    ),
  })),
  { id: "other", name: "Another provider", args: ["auth", "login"] },
  { id: "remove", name: "Remove a sign-in", args: ["auth", "logout"], signsOut: true },
];

export const makeOpenCodeSignIn = Effect.fn("makeOpenCodeSignIn")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly home: string;
  readonly cwd: string;
  readonly enabled: boolean;
  readonly generation: Effect.Effect<"v1" | "v2">;
  /** Runs `opencode` with these arguments and the instance's environment. */
  readonly run: (args: ReadonlyArray<string>) => Effect.Effect<unknown>;
  readonly onChanged: Effect.Effect<void>;
  readonly hasNoSignIn: Effect.Effect<boolean>;
}) {
  const dataHome = openCodeDataHome(options.environment, options.home);
  // OpenCode 2 may start a background service to sign in; an added account's one is stopped again.
  const stopService = isProviderAccountFolder(dataHome.replace(/[\\/]data[\\/]?$/, ""))
    ? Effect.flatMap(options.generation, (generation) =>
        generation === "v2" ? options.run(["service", "stop"]) : Effect.void,
      )
    : Effect.void;
  return yield* makeTerminalSignIn({
    instanceId: options.instanceId,
    bindingKey: `opencode:${dataHome}`,
    methods: openCodeSignInMethods(options.generation),
    binaryPath: options.binaryPath,
    environment: options.environment,
    cwd: options.cwd,
    enabled: options.enabled,
    onChanged: stopService.pipe(Effect.andThen(options.onChanged)),
    hasNoSignIn: options.hasNoSignIn,
  });
});
