/**
 * Tests an API key and lists the models an account could use. It saves nothing, and its errors are
 * our own sentences: never provider text, the reply or the key.
 */
import {
  API_ACCOUNT_KEY_VARIABLE,
  ApiProviderCheckError,
  type ApiProviderModel,
  type CheckApiProviderInput,
  type CheckApiProviderResult,
} from "@t3tools/contracts/apiProvider";
import {
  type ApiProviderEndpoint,
  getApiProvider,
  resolveApiProviderEndpoint,
} from "@t3tools/shared/apiProviders";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerSettings from "../serverSettings.ts";
import { endpointProblemDetail } from "./problems.ts";

export class ApiProviderCheck extends Context.Service<
  ApiProviderCheck,
  {
    readonly check: (
      input: CheckApiProviderInput,
    ) => Effect.Effect<CheckApiProviderResult, ApiProviderCheckError>;
  }
>()("t3/apiProviders/ApiProviderCheck") {}

const TOTAL_TIMEOUT = "20 seconds";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 10;
const MAX_MODELS = 2000;
const NOT_CHAT_ID = /(embed|rerank|whisper|tts|moderation|guard|image|ocr|transcri)/i;
const NOT_CHAT_TYPE =
  /^(embeddings?|image|rerank|moderation|audio|transcri(be|ption)|video|speech|realtime|decision)$/i;

type Reason = ApiProviderCheckError["reason"];

const failure = (reason: Reason, detail: string) => new ApiProviderCheckError({ reason, detail });

const sentence = (reason: Reason, name: string): ApiProviderCheckError =>
  failure(
    reason,
    {
      badKey: `${name} rejected this key. Check it and try again.`,
      missingKey: `Add an API key for ${name}.`,
      unreachable: `Couldn't reach ${name}. Check the address and that it is running.`,
      timeout: `${name} took too long to answer.`,
      rateLimited: `${name} is limiting requests right now. Wait a moment and try again.`,
      badReply: `${name} returned a reply MeshRouter couldn't read.`,
      notFound: "That API account no longer exists.",
      blockedByPolicy: "Your organization's provider policy turns off API providers.",
      unknownProvider: endpointProblemDetail("unknownProvider", name, "codex"),
      harnessUnavailable: `${name} can't run with that program.`,
      badAddress: endpointProblemDetail("addressInvalid", name, "codex"),
    }[reason],
  );

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

const strings = (value: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(value) ? value.filter((item) => typeof item === "string") : undefined;

const boolean = (value: unknown) => (typeof value === "boolean" ? value : undefined);

const positiveInt = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/** One row of any provider's model list, or undefined for something that can't run an agent. */
const readModel = (endpoint: ApiProviderEndpoint, value: unknown): ApiProviderModel | undefined => {
  const row = record(value);
  if (!row) return undefined;
  const { modelsShape, id: providerId } = endpoint.provider;
  const namedById = modelsShape === "cohere" || modelsShape === "fireworks";
  const rawId = namedById ? row.name : row.id;
  if (typeof rawId !== "string") return undefined;
  // Google's OpenAI-style list prefixes "models/"; chat requests take the bare id.
  const id = (providerId === "gemini" ? rawId.replace(/^models\//, "") : rawId).trim();
  if (!id || id.length > 256 || NOT_CHAT_ID.test(id)) return undefined;
  const kinds = [row.type, row.model_type];
  if (kinds.some((kind) => typeof kind === "string" && NOT_CHAT_TYPE.test(kind))) return undefined;
  // DeepInfra keeps its facts in `metadata`, and tags everything that chats.
  const metadata = record(row.metadata);
  const tags = strings(metadata?.tags);
  if (tags && !tags.includes("chat")) return undefined;
  const endpoints = strings(row.endpoints);
  if (modelsShape === "cohere" && endpoints && !endpoints.includes("chat")) return undefined;

  const hosts = (Array.isArray(row.providers) ? row.providers : []).flatMap((host) => {
    const fields = record(host);
    return fields ? [fields] : [];
  });
  const liveWindows = hosts
    .filter((host) => host.status === undefined || host.status === "live")
    .flatMap((host) => positiveInt(host.context_length) ?? []);
  const contextWindow =
    positiveInt(row.context_length) ??
    positiveInt(row.context_window) ??
    positiveInt(row.max_context_length) ??
    positiveInt(row.contextLength) ??
    positiveInt(row.max_input_tokens) ??
    // vLLM, Novita, OpenCode Zen and DeepInfra, in that order.
    positiveInt(row.max_model_len) ??
    positiveInt(row.context_size) ??
    positiveInt(record(row.limit)?.context) ??
    positiveInt(metadata?.context_length) ??
    (liveWindows.length > 0 ? Math.min(...liveWindows) : undefined);

  const capabilities = record(row.capabilities);
  const modalities =
    strings(record(row.architecture)?.input_modalities) ??
    strings(row.input_modalities) ??
    strings(record(row.modalities)?.input);
  const images =
    // Zen lists types such as "image/png".
    modalities?.some((modality) => /^image\b/.test(modality)) ??
    boolean(row.supportsImageInput) ??
    boolean(capabilities?.vision) ??
    (tags?.includes("vision") || undefined);

  const parameters = strings(row.supported_parameters);
  const hostTools = hosts.flatMap((host) => boolean(host.supports_tools) ?? []);
  const features = strings(row.features) ?? strings(row.capabilities);
  const hasToolFeature = features?.some((feature) =>
    /^(strict_tools|tools|function[-_]calling|tool_calls)$/.test(feature),
  );
  const tools =
    parameters?.includes("tools") ??
    boolean(row.supportsTools) ??
    boolean(capabilities?.function_calling) ??
    boolean(record(capabilities?.tools)?.supported) ??
    (hostTools.length > 0 ? hostTools.includes(true) : undefined) ??
    // Cohere lists every feature, so a missing one is a real "no". Elsewhere it may not be.
    (modelsShape === "cohere" ? hasToolFeature : hasToolFeature || undefined);
  if (tools === false) return undefined;

  const label = [row.display_name, row.displayName, namedById ? undefined : row.name]
    .find((candidate) => typeof candidate === "string" && candidate.trim() !== "")
    ?.toString()
    .trim();
  return {
    id,
    name: label ?? id,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(images === undefined ? {} : { images }),
    ...(tools === undefined ? {} : { tools }),
  };
};

const nextPage = (endpoint: ApiProviderEndpoint, body: unknown): [string, string] | undefined => {
  const page = record(body);
  const token = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  switch (endpoint.provider.modelsShape) {
    case "anthropic": {
      const last = token(page?.last_id);
      return page?.has_more === true && last ? ["after_id", last] : undefined;
    }
    case "cohere": {
      const next = token(page?.next_page_token);
      return next ? ["page_token", next] : undefined;
    }
    case "fireworks": {
      const next = token(page?.nextPageToken);
      return next ? ["pageToken", next] : undefined;
    }
    default:
      return undefined;
  }
};

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const settings = yield* ServerSettings.ServerSettingsService;

  /** The status and at most 8 MB of the reply. */
  const send = (endpoint: ApiProviderEndpoint, request: HttpClientRequest.HttpClientRequest) => {
    const name = endpoint.provider.name;
    return Effect.gen(function* () {
      const response = yield* http
        .execute(request)
        .pipe(Effect.mapError(() => sentence("unreachable", name)));
      let size = 0;
      const chunks: Array<Uint8Array> = [];
      yield* response.stream.pipe(
        Stream.mapError(() => sentence("unreachable", name)),
        Stream.runForEach((chunk) => {
          size += chunk.byteLength;
          if (size > MAX_BODY_BYTES) return Effect.fail(sentence("badReply", name));
          chunks.push(chunk);
          return Effect.void;
        }),
      );
      return { status: response.status, text: Buffer.concat(chunks).toString("utf8") };
    }).pipe(
      // A redirect could carry the key to another origin.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.scoped,
    );
  };

  const authorize = (
    endpoint: ApiProviderEndpoint,
    request: HttpClientRequest.HttpClientRequest,
    apiKey: string,
  ) => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (endpoint.provider.modelsShape === "anthropic") headers["anthropic-version"] = "2023-06-01";
    if (apiKey) {
      if (endpoint.provider.auth === "x-api-key") headers["x-api-key"] = apiKey;
      else headers.authorization = `Bearer ${apiKey}`;
    }
    return HttpClientRequest.setHeaders(request, headers);
  };

  const listModels = Effect.fn("ApiProviderCheck.listModels")(function* (
    endpoint: ApiProviderEndpoint,
    apiKey: string,
  ) {
    const { name, group } = endpoint.provider;
    // A server of the person's own may have no list, which is not an error.
    const ownServer = group === "local" || group === "custom";
    const models = new Map<string, ApiProviderModel>();
    const url = new URL(endpoint.modelsUrl);
    for (let page = 0; page < MAX_PAGES && models.size < MAX_MODELS; page++) {
      const { status, text } = yield* send(
        endpoint,
        authorize(endpoint, HttpClientRequest.get(url.toString()), apiKey),
      );
      // Gemini and xAI answer a bad key with 400.
      if (
        status === 401 ||
        status === 403 ||
        (status === 400 && /api.?key|credential/i.test(text))
      ) {
        return yield* sentence("badKey", name);
      }
      if (status === 429) return yield* sentence("rateLimited", name);
      if (status >= 500) return yield* sentence("unreachable", name);
      const body = yield* decodeJson(text).pipe(Effect.orElseSucceed(() => undefined));
      // Z.ai answers a bad key with 200 and `success: false`.
      if (status === 200 && record(body)?.success === false) {
        return yield* sentence("badKey", name);
      }
      const rows = Array.isArray(body) ? body : (record(body)?.data ?? record(body)?.models);
      if (status < 200 || status >= 300 || !Array.isArray(rows)) {
        if (ownServer) return { models: [], listed: false };
        return yield* sentence("badReply", name);
      }
      for (const row of rows) {
        const model = readModel(endpoint, row);
        if (model && models.size < MAX_MODELS) models.set(model.id, model);
      }
      const next = nextPage(endpoint, body);
      if (!next) break;
      url.searchParams.set(...next);
    }
    return { models: [...models.values()], listed: true };
  });

  /** A public model list proves nothing, so ask for a chat with no messages. It costs nothing. */
  const probeKey = Effect.fn("ApiProviderCheck.probeKey")(function* (
    endpoint: ApiProviderEndpoint,
    probeUrl: string,
    apiKey: string,
    models: ReadonlyArray<ApiProviderModel>,
  ) {
    // Some providers answer 404 for a made-up id, before they look at the key.
    const model =
      models.find((candidate) => endpoint.provider.defaultModels.includes(candidate.id)) ??
      models[0];
    if (!model) return false;
    const { status } = yield* send(
      endpoint,
      authorize(
        endpoint,
        HttpClientRequest.post(probeUrl).pipe(
          HttpClientRequest.bodyJsonUnsafe({ model: model.id, messages: [] }),
        ),
        apiKey,
      ),
    );
    if (status === 401 || status === 403) {
      return yield* sentence("badKey", endpoint.provider.name);
    }
    return true;
  });

  /** A server of the person's own refuses its model list without a key when it needs one. */
  const keyNeeded = Effect.fn("ApiProviderCheck.keyNeeded")(function* (
    endpoint: ApiProviderEndpoint,
  ) {
    const probe = Effect.gen(function* () {
      const { status } = yield* send(
        endpoint,
        authorize(endpoint, HttpClientRequest.get(endpoint.modelsUrl), ""),
      );
      return status === 401 || status === 403;
    });
    return yield* probe.pipe(
      Effect.orElseSucceed(() => false),
      Effect.catchDefect(() => Effect.succeed(false)),
      Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.succeed(false) }),
    );
  });

  const resolveAccount = Effect.fn("ApiProviderCheck.resolveAccount")(function* (
    input: CheckApiProviderInput,
  ) {
    if (input.type === "new") {
      return {
        ref: { id: input.providerId, baseUrl: input.baseUrl },
        harness: input.harness,
        apiKey: input.apiKey,
      };
    }
    // Only the saved address is used, so a saved key can't be sent anywhere else.
    const saved = yield* settings.getSettings.pipe(
      Effect.mapError(() => failure("notFound", "MeshRouter couldn't read the saved account.")),
    );
    const account = saved.providerInstances[input.instanceId];
    const harness = account?.driver;
    if (!account?.apiProvider || (harness !== "claudeAgent" && harness !== "codex")) {
      return yield* sentence("notFound", "");
    }
    const savedKey = account.environment?.findLast(
      (variable) => variable.name === API_ACCOUNT_KEY_VARIABLE,
    )?.value;
    return {
      ref: account.apiProvider,
      harness: harness === "codex" ? ("codex" as const) : ("claudeAgent" as const),
      apiKey: input.apiKey ?? (typeof savedKey === "string" ? savedKey : ""),
    };
  });

  const run = Effect.fn("ApiProviderCheck.run")(function* (input: CheckApiProviderInput) {
    if (settings.managedPolicy?.limits?.providers?.allowedDrivers !== undefined) {
      return yield* sentence("blockedByPolicy", "");
    }
    const account = yield* resolveAccount(input);
    const resolved = resolveApiProviderEndpoint(account.ref, account.harness);
    if (!resolved.ok) {
      const name = getApiProvider(account.ref.id)?.name ?? account.ref.id;
      const reason: Reason =
        resolved.problem === "unknownProvider" || resolved.problem === "harnessUnavailable"
          ? resolved.problem
          : "badAddress";
      return yield* failure(reason, endpointProblemDetail(resolved.problem, name, account.harness));
    }
    const { endpoint } = resolved;
    const { name, group, keyRequired } = endpoint.provider;
    const apiKey = account.apiKey.trim();
    if (!apiKey && keyRequired) return yield* sentence("missingKey", name);
    if (/[^\x21-\x7e]/.test(apiKey)) return yield* sentence("badKey", name);

    const checked = yield* Effect.gen(function* () {
      const { models, listed } = yield* listModels(endpoint, apiKey);
      const proven = endpoint.probeUrl
        ? yield* probeKey(endpoint, endpoint.probeUrl, apiKey, models)
        : listed && group !== "local" && group !== "custom";
      return { models, keyChecked: proven };
    }).pipe(
      Effect.timeoutOrElse({
        duration: TOTAL_TIMEOUT,
        orElse: () => Effect.fail(sentence("timeout", name)),
      }),
      // A defect's message could quote a request header, so it never leaves this function.
      Effect.catchDefect(() => Effect.fail(sentence("badReply", name))),
    );
    if (checked.keyChecked || apiKey === "" || endpoint.provider.address === "fixed") {
      return checked;
    }
    return { ...checked, keyChecked: yield* keyNeeded(endpoint) };
  });

  return ApiProviderCheck.of({ check: run });
});

export const layer = Layer.effect(ApiProviderCheck, make);
