/**
 * The folder Pi runs an API account from: the models it may use, all of them reached through the
 * loopback bridge. The bridge's token comes from the environment, so no file holds a secret.
 */
import type { ApiProviderModelInfo } from "@t3tools/contracts/apiProvider";
import { apiEffortLevels, type ApiProviderEndpoint } from "@t3tools/shared/apiProviders";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/** Pi stores this provider id in saved sessions, so it must never change. */
export const PI_API_PROVIDER = "meshrouter";

export interface PiAccountModel {
  readonly slug: string;
  readonly name: string;
  readonly info?: ApiProviderModelInfo | undefined;
}

const DEFAULT_CONTEXT_TOKENS = 128_000;
/** Pi's own default. Pi always sends a limit; the bridge drops this one, so the provider decides. */
export const PI_UNSET_OUTPUT_TOKENS = 16_384;
// Anthropic's format has to name a limit. The same one Claude Code starts from.
const ANTHROPIC_OUTPUT_TOKENS = 32_000;

const modelsJson = (input: {
  readonly endpoint: ApiProviderEndpoint;
  readonly origin: string;
  readonly tokenVariable: string;
  readonly models: ReadonlyArray<PiAccountModel>;
}) => {
  const { endpoint, origin } = input;
  const anthropic = endpoint.harness === "claudeAgent";
  const offered = apiEffortLevels(endpoint.provider.id);
  const level = (name: string) => (offered.includes(name) ? name : null);
  return {
    providers: {
      [PI_API_PROVIDER]: {
        name: endpoint.provider.name,
        baseUrl: anthropic ? origin : `${origin}/v1`,
        api: anthropic ? "anthropic-messages" : "openai-responses",
        apiKey: "$" + input.tokenVariable,
        models: input.models.map(({ slug, name, info }) => ({
          id: slug,
          name,
          // The model lists don't say which models reason, so every one gets the control.
          reasoning: true,
          // "off" is Default: the bridge sends the provider nothing for it.
          thinkingLevelMap: {
            off: "default",
            minimal: null,
            low: level("low"),
            medium: level("medium"),
            high: level("high"),
            xhigh: level("xhigh"),
            max: level("max"),
          },
          input: info?.images === false ? ["text"] : ["text", "image"],
          contextWindow: info?.contextWindow ?? DEFAULT_CONTEXT_TOKENS,
          maxTokens: anthropic ? ANTHROPIC_OUTPUT_TOKENS : PI_UNSET_OUTPUT_TOKENS,
          ...(anthropic ? { compat: { forceAdaptiveThinking: true } } : {}),
          // OpenAI keeps nothing, so its reasoning has to come back with each reply.
          ...(endpoint.provider.id === "openai"
            ? { samplingParams: { include: ["reasoning.encrypted_content"] } }
            : {}),
        })),
      },
    },
  };
};

/** What Pi needs from the person's own settings on Windows, where it has to be told its shell. */
const windowsShellSettings = (text: string): Record<string, string> => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object") return {};
    return Object.fromEntries(
      ["shellPath", "shellCommandPrefix"].flatMap((key) => {
        const value = (parsed as Record<string, unknown>)[key];
        return typeof value === "string" ? [[key, value]] : [];
      }),
    );
  } catch {
    return {};
  }
};

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** A running Pi may read these, so each one appears whole or not at all. */
const writeWhole = Effect.fn("writeWholePiFile")(function* (
  directory: string,
  name: string,
  value: unknown,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = path.join(directory, name);
  const staging = `${target}.new`;
  yield* fileSystem.writeFileString(staging, `${yield* encodeJson(value)}\n`, { mode: 0o600 });
  yield* fileSystem.chmod(staging, 0o600);
  yield* fileSystem.rename(staging, target);
});

export const writePiAccountFiles = Effect.fn("writePiAccountFiles")(function* (input: {
  readonly directory: string;
  readonly endpoint: ApiProviderEndpoint;
  readonly origin: string;
  readonly tokenVariable: string;
  readonly models: ReadonlyArray<PiAccountModel>;
  /** The person's own Pi settings file, read on Windows only. */
  readonly personSettingsPath: string | undefined;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const shell =
    input.personSettingsPath === undefined
      ? {}
      : windowsShellSettings(
          yield* fileSystem
            .readFileString(input.personSettingsPath)
            .pipe(Effect.orElseSucceed(() => "")),
        );
  yield* writeWhole(input.directory, "models.json", modelsJson(input));
  yield* writeWhole(input.directory, "settings.json", {
    ...shell,
    defaultProvider: PI_API_PROVIDER,
    defaultModel: input.models[0]!.slug,
    defaultThinkingLevel: "off",
    // A project's own settings could send this account's requests somewhere else.
    defaultProjectTrust: "never",
  });
});
