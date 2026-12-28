import * as Schema from "effect/Schema";

import { PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

// Declared beside the instance config, which carries them, so the two modules do not form a cycle.
export { ApiProviderModelInfo, ApiProviderRef } from "./providerInstance.ts";

/** The environment variable of an API account that holds its key. Only the server reads it. */
export const API_ACCOUNT_KEY_VARIABLE = "MESHROUTER_API_KEY";

/** Set in the environment an API account's Claude Code or Codex launches with. */
export const API_ACCOUNT_MARKER_VARIABLE = "MESHROUTER_API_ACCOUNT";

/** What a snapshot tells clients. */
export const ServerApiProvider = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
});
export type ServerApiProvider = typeof ServerApiProvider.Type;

/** Equals the driver kind of the account. */
export const ApiHarness = Schema.Literals(["claudeAgent", "codex", "pi"]);
export type ApiHarness = typeof ApiHarness.Type;

const ApiKeyInput = Schema.String.check(Schema.isMaxLength(4096));

export const CheckApiProviderInput = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("new"),
    providerId: TrimmedNonEmptyString,
    harness: ApiHarness,
    baseUrl: Schema.optionalKey(Schema.String),
    /** "" when the provider needs none. Plain text only, never a SecretReference. */
    apiKey: ApiKeyInput,
  }),
  Schema.Struct({
    type: Schema.Literal("saved"),
    instanceId: ProviderInstanceId,
    /** Tries a replacement key at the saved address. */
    apiKey: Schema.optionalKey(ApiKeyInput),
  }),
]);
export type CheckApiProviderInput = typeof CheckApiProviderInput.Type;

export const ApiProviderModel = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  contextWindow: Schema.optionalKey(PositiveInt),
  images: Schema.optionalKey(Schema.Boolean),
  /** Absent = unknown. Models known to be false are never returned. */
  tools: Schema.optionalKey(Schema.Boolean),
});
export type ApiProviderModel = typeof ApiProviderModel.Type;

export const CheckApiProviderResult = Schema.Struct({
  models: Schema.Array(ApiProviderModel),
  /** False when the service answered but nothing proved the key. */
  keyChecked: Schema.Boolean,
});
export type CheckApiProviderResult = typeof CheckApiProviderResult.Type;

export class ApiProviderCheckError extends Schema.TaggedError<ApiProviderCheckError>()(
  "ApiProviderCheckError",
  {
    reason: Schema.Literals([
      "unknownProvider",
      "harnessUnavailable",
      "badAddress",
      "missingKey",
      "badKey",
      "unreachable",
      "timeout",
      "rateLimited",
      "badReply",
      "notFound",
      "blockedByPolicy",
    ]),
    /** Our own sentence. Never provider text, never the key. */
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}
