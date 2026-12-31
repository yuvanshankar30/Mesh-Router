/**
 * The loopback bridge every API account goes through. Claude Code and Codex get its address and a
 * random token; the provider's key stays in the server process.
 */
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import type { ApiProviderEndpoint } from "@meshrouter/shared/apiProviders";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

export interface ApiBridgeRoute {
  readonly instanceId: ProviderInstanceId;
  /** The account's name, as the person knows it; messages name this, not the provider type. */
  readonly accountName: string;
  /**
   * `wire` says what to speak upstream: POST `${baseUrl}/v1/messages` (anthropic),
   * `${baseUrl}/responses` (responses) or `${baseUrl}/chat/completions` (chat).
   */
  readonly endpoint: ApiProviderEndpoint;
  /** "" = send no auth. */
  readonly apiKey: Redacted.Redacted<string>;
  /** First is the default. */
  readonly models: ReadonlyArray<{ readonly slug: string; readonly images?: boolean | undefined }>;
}

export interface ApiBridgeAddress {
  /** "http://127.0.0.1:PORT", with no path. */
  readonly origin: string;
  /** "mrb_..." */
  readonly token: Redacted.Redacted<string>;
}

export class ApiBridgeError extends Schema.TaggedError<ApiBridgeError>()("ApiBridgeError", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export class ApiBridge extends Context.Service<
  ApiBridge,
  {
    /** The route lives until the scope closes; closing it aborts open requests. */
    readonly register: (
      route: ApiBridgeRoute,
    ) => Effect.Effect<ApiBridgeAddress, ApiBridgeError, Scope.Scope>;
  }
>()("meshrouter/apiProviders/ApiBridge") {}
