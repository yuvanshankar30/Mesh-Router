/**
 * The API providers MeshRouter can run Claude Code, Codex or Pi on. Pure data and pure functions:
 * the server and both clients read the same list.
 */
import { isPrivateNetworkHost } from "./hostClassification.ts";

export type ApiHarness = "claudeAgent" | "codex" | "pi";
/** The programs whose wire format the bridge accepts. Pi sends one of the two. */
export type ApiWireProgram = Exclude<ApiHarness, "pi">;
/** direct = the provider's own wire format passes through; translate = Chat Completions. */
export type ApiRoute = "direct" | "translate";
export type ApiProviderQuirk =
  | "max-completion-tokens"
  | "short-tool-ids"
  | "no-stream-options"
  | "no-parallel-tool-calls"
  /** Its reasoning models refuse `stop`. */
  | "no-stop"
  | "thought-signature"
  | "echo-reasoning-content"
  | "echo-reasoning-details"
  /** Takes `reasoning: {effort}` rather than `reasoning_effort`. */
  | "reasoning-object";

export interface ApiProviderDefinition {
  readonly id: string;
  readonly name: string;
  readonly group: "popular" | "open" | "local" | "custom";
  /** Key into API_PROVIDER_LOGOS; null shows initials. */
  readonly logo: string | null;
  readonly keyUrl: string | null;
  readonly keyRequired: boolean;
  readonly keyPlaceholder?: string;
  readonly address: "fixed" | "editable" | "required";
  /** Ends before /chat/completions. */
  readonly chatBaseUrl: string | null;
  /** Ends before /v1/messages. */
  readonly anthropicBaseUrl: string | null;
  /** Ends before /responses. Set for OpenAI only. */
  readonly responsesBaseUrl: string | null;
  /** Null = derive from the address. */
  readonly modelsUrl: string | null;
  readonly modelsShape: "openai" | "anthropic" | "cohere" | "fireworks";
  /** The model list answers without a key, so it proves nothing about one. */
  readonly modelsPublic: boolean;
  readonly auth: "bearer" | "x-api-key";
  readonly claudeAgent: ApiRoute | null;
  readonly codex: ApiRoute | null;
  /** The program the add form starts on. Every provider also runs on the others it allows. */
  readonly suggestedHarness?: "pi";
  readonly anthropicDialect: "full" | "basic";
  readonly defaultModels: ReadonlyArray<string>;
  readonly smallModel?: string;
  readonly quirks: ReadonlyArray<ApiProviderQuirk>;
  /** English source text; clients translate. */
  readonly hint?: string;
}

type Entry = Pick<ApiProviderDefinition, "id" | "name" | "group" | "defaultModels"> &
  Partial<ApiProviderDefinition>;

/** A hosted provider reached over Chat Completions, which both programs need translated. */
const provider = (entry: Entry): ApiProviderDefinition => ({
  logo: entry.id,
  keyUrl: null,
  keyRequired: true,
  address: "fixed",
  chatBaseUrl: null,
  anthropicBaseUrl: null,
  responsesBaseUrl: null,
  modelsUrl: entry.chatBaseUrl ? `${entry.chatBaseUrl}/models` : null,
  modelsShape: "openai",
  modelsPublic: false,
  auth: "bearer",
  claudeAgent: entry.anthropicBaseUrl ? "direct" : "translate",
  codex: "translate",
  anthropicDialect: "basic",
  quirks: [],
  ...entry,
});

const local = (entry: Pick<Entry, "id" | "name"> & Partial<Entry>) =>
  provider({
    group: "local",
    keyRequired: false,
    address: "editable",
    defaultModels: [],
    modelsUrl: null,
    ...entry,
  });

export const API_PROVIDERS: ReadonlyArray<ApiProviderDefinition> = [
  provider({
    id: "openrouter",
    name: "OpenRouter",
    group: "popular",
    chatBaseUrl: "https://openrouter.ai/api/v1",
    anthropicBaseUrl: "https://openrouter.ai/api",
    anthropicDialect: "full",
    modelsUrl: "https://openrouter.ai/api/v1/models/user",
    keyUrl: "https://openrouter.ai/settings/keys",
    defaultModels: ["anthropic/claude-sonnet-5.6", "openai/gpt-6.3-astra", "z-ai/glm-5.4"],
    quirks: ["echo-reasoning-details", "reasoning-object"],
  }),
  provider({
    id: "anthropic",
    name: "Anthropic",
    group: "popular",
    anthropicBaseUrl: "https://api.anthropic.com",
    anthropicDialect: "full",
    codex: null,
    auth: "x-api-key",
    modelsUrl: "https://api.anthropic.com/v1/models?limit=1000",
    modelsShape: "anthropic",
    keyUrl: "https://platform.claude.com/settings/keys",
    defaultModels: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"],
    smallModel: "claude-haiku-5-5",
  }),
  provider({
    id: "openai",
    name: "OpenAI",
    group: "popular",
    chatBaseUrl: "https://api.openai.com/v1",
    responsesBaseUrl: "https://api.openai.com/v1",
    codex: "direct",
    keyUrl: "https://platform.openai.com/api-keys",
    defaultModels: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"],
    quirks: ["max-completion-tokens", "no-stop"],
  }),
  provider({
    id: "gemini",
    name: "Google Gemini",
    group: "popular",
    chatBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/apikey",
    defaultModels: ["gemini-4-carbon", "gemini-4-neon", "gemini-3.8-flash"],
    smallModel: "gemini-3.8-flash",
    quirks: ["thought-signature"],
  }),
  provider({
    id: "xai",
    name: "xAI Grok",
    group: "popular",
    chatBaseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai/team/default/api-keys",
    defaultModels: ["grok-4.7", "grok-4.6"],
    quirks: ["no-stop"],
  }),
  provider({
    id: "mistral",
    name: "Mistral",
    group: "popular",
    chatBaseUrl: "https://api.mistral.ai/v1",
    keyUrl: "https://console.mistral.ai",
    defaultModels: ["mistral-large-4-0", "mistral-medium-3-5"],
    quirks: ["short-tool-ids", "no-stream-options"],
  }),
  provider({
    id: "cohere",
    name: "Cohere",
    group: "popular",
    chatBaseUrl: "https://api.cohere.ai/compatibility/v1",
    modelsUrl: "https://api.cohere.com/v1/models?page_size=1000",
    modelsShape: "cohere",
    keyUrl: "https://dashboard.cohere.com/api-keys",
    defaultModels: ["command-a-plus-05-2026", "command-a-reasoning-08-2025"],
    quirks: ["no-parallel-tool-calls"],
  }),
  provider({
    id: "opencode-zen",
    name: "OpenCode Zen",
    group: "popular",
    chatBaseUrl: "https://opencode.ai/inference/openai/v1",
    anthropicBaseUrl: "https://opencode.ai/inference/anthropic",
    modelsUrl: "https://opencode.ai/inference/v1/models",
    keyUrl: "https://opencode.ai/console",
    defaultModels: ["glm-5.3", "kimi-k3.1-pro", "deepseek-v4.1-flash"],
  }),
  provider({
    id: "zai",
    name: "Z.ai GLM",
    group: "open",
    chatBaseUrl: "https://api.z.ai/api/paas/v4",
    anthropicBaseUrl: "https://api.z.ai/api/anthropic",
    keyUrl: "https://z.ai/manage-apikey/apikey-list",
    defaultModels: ["glm-5.4", "glm-5.3", "glm-4.7"],
    quirks: ["echo-reasoning-content"],
  }),
  provider({
    id: "zhipu",
    name: "Zhipu BigModel (China)",
    group: "open",
    chatBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    anthropicBaseUrl: "https://open.bigmodel.cn/api/anthropic",
    keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
    defaultModels: ["glm-5.4", "glm-5.2", "glm-4.7"],
    quirks: ["echo-reasoning-content"],
  }),
  provider({
    id: "deepseek",
    name: "DeepSeek",
    group: "open",
    chatBaseUrl: "https://api.deepseek.com",
    anthropicBaseUrl: "https://api.deepseek.com/anthropic",
    keyUrl: "https://platform.deepseek.com/api_keys",
    defaultModels: ["deepseek-v4-pro", "deepseek-flash"],
    smallModel: "deepseek-flash",
    suggestedHarness: "pi",
    quirks: ["echo-reasoning-content"],
  }),
  provider({
    id: "moonshot",
    name: "Moonshot Kimi",
    group: "open",
    chatBaseUrl: "https://api.moonshot.ai/v1",
    anthropicBaseUrl: "https://api.moonshot.ai/anthropic",
    keyUrl: "https://platform.kimi.ai/console/api-keys",
    defaultModels: ["kimi-k3.1-pro", "kimi-k3"],
    quirks: ["echo-reasoning-content"],
  }),
  provider({
    id: "qwen",
    name: "Qwen (Alibaba, Singapore)",
    group: "open",
    chatBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    anthropicBaseUrl: "https://dashscope-intl.aliyuncs.com/apps/anthropic",
    keyUrl: "https://modelstudio.console.alibabacloud.com/ap-southeast-1/settings/api-key",
    defaultModels: ["qwen4-max", "qwen3.8-max", "qwen3.7-max"],
    quirks: ["echo-reasoning-content"],
  }),
  provider({
    id: "minimax",
    name: "MiniMax",
    group: "open",
    chatBaseUrl: "https://api.minimax.io/v1",
    anthropicBaseUrl: "https://api.minimax.io/anthropic",
    keyUrl: "https://platform.minimax.io/user-center/basic-information/interface-key",
    defaultModels: ["MiniMax-M4", "MiniMax-M3.1-Flash", "MiniMax-M3"],
    smallModel: "MiniMax-M3.1-Flash",
    quirks: ["echo-reasoning-content"],
  }),
  provider({
    id: "huggingface",
    name: "Hugging Face",
    group: "open",
    chatBaseUrl: "https://router.huggingface.co/v1",
    anthropicBaseUrl: "https://router.huggingface.co",
    modelsPublic: true,
    keyUrl:
      "https://huggingface.co/settings/tokens/new?ownUserPermissions=inference.serverless.write&tokenType=fineGrained",
    defaultModels: [
      "zai-org/GLM-5.3",
      "moonshotai/Kimi-K3.1-Pro",
      "deepseek-ai/DeepSeek-V4.1-Flash",
    ],
  }),
  provider({
    id: "groq",
    name: "Groq",
    group: "open",
    chatBaseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    defaultModels: ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
  }),
  provider({
    id: "cerebras",
    name: "Cerebras",
    group: "open",
    chatBaseUrl: "https://api.cerebras.ai/v1",
    keyUrl: "https://cloud.cerebras.ai",
    defaultModels: ["gpt-oss-120b", "qwen-3.8-27b"],
  }),
  provider({
    id: "together",
    name: "Together AI",
    group: "open",
    chatBaseUrl: "https://api.together.ai/v1",
    keyUrl: "https://api.together.ai/settings/projects/~current/api-keys",
    defaultModels: [
      "zai-org/GLM-5.3",
      "moonshotai/Kimi-K3.1-Pro",
      "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    ],
  }),
  provider({
    id: "fireworks",
    name: "Fireworks AI",
    group: "open",
    chatBaseUrl: "https://api.fireworks.ai/inference/v1",
    anthropicBaseUrl: "https://api.fireworks.ai/inference",
    modelsUrl: "https://api.fireworks.ai/v1/accounts/fireworks/models?pageSize=200",
    modelsShape: "fireworks",
    keyUrl: "https://app.fireworks.ai/settings/users/api-keys",
    defaultModels: ["accounts/fireworks/models/glm-5p3", "accounts/fireworks/models/kimi-k3"],
  }),
  provider({
    id: "deepinfra",
    name: "DeepInfra",
    group: "open",
    chatBaseUrl: "https://api.deepinfra.com/v1/openai",
    anthropicBaseUrl: "https://api.deepinfra.com/anthropic",
    keyUrl: "https://deepinfra.com/dash/keys",
    defaultModels: [
      "zai-org/GLM-5.3",
      "moonshotai/Kimi-K3.1-Pro",
      "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    ],
  }),
  provider({
    id: "sambanova",
    name: "SambaNova",
    group: "open",
    chatBaseUrl: "https://api.sambanova.ai/v1",
    anthropicBaseUrl: "https://api.sambanova.ai",
    modelsPublic: true,
    keyUrl: "https://cloud.sambanova.ai/apis",
    defaultModels: ["GLM-5.3", "MiniMax-M3.1-Flash", "gpt-oss-120b"],
  }),
  provider({
    id: "novita",
    name: "Novita AI",
    group: "open",
    chatBaseUrl: "https://api.novita.ai/openai/v1",
    anthropicBaseUrl: "https://api.novita.ai/anthropic",
    modelsPublic: true,
    keyUrl: "https://novita.ai/settings/key-management",
    defaultModels: ["zai-org/glm-5.3", "moonshotai/kimi-k3.1-pro", "deepseek/deepseek-v4.1-flash"],
  }),
  provider({
    id: "nebius",
    name: "Nebius Token Factory",
    group: "open",
    chatBaseUrl: "https://api.tokenfactory.nebius.com/v1",
    keyUrl: "https://tokenfactory.nebius.com",
    suggestedHarness: "pi",
    defaultModels: ["zai-org/GLM-5.4", "zai-org/GLM-5.3"],
  }),
  provider({
    id: "nvidia",
    name: "NVIDIA",
    group: "open",
    chatBaseUrl: "https://integrate.api.nvidia.com/v1",
    modelsPublic: true,
    keyUrl: "https://build.nvidia.com",
    defaultModels: ["nvidia/nemotron-3.5-super-vl-120b-a12b", "z-ai/glm-5.3-flash"],
  }),
  provider({
    id: "hyperbolic",
    name: "Hyperbolic",
    group: "open",
    chatBaseUrl: "https://api.hyperbolic.ai/inference/v1",
    keyUrl: "https://app.hyperbolic.ai/settings/api-keys",
    defaultModels: ["glm-5.3", "glm-5.3-flash"],
  }),
  local({ id: "lmstudio", name: "LM Studio", chatBaseUrl: "http://localhost:1234/v1" }),
  local({ id: "ollama", name: "Ollama", chatBaseUrl: "http://localhost:11434/v1" }),
  local({
    id: "vllm",
    name: "vLLM",
    chatBaseUrl: "http://localhost:8000/v1",
    hint: "Start it with --enable-auto-tool-choice and a tool call parser.",
  }),
  local({
    id: "llamacpp",
    name: "llama.cpp",
    logo: null,
    chatBaseUrl: "http://localhost:9931/v1",
    hint: "Older versions use port 8080.",
  }),
  provider({
    id: "custom-openai",
    name: "OpenAI-compatible",
    group: "custom",
    logo: null,
    keyRequired: false,
    address: "required",
    claudeAgent: "translate",
    suggestedHarness: "pi",
    defaultModels: [],
  }),
  provider({
    id: "custom-anthropic",
    name: "Anthropic-compatible",
    group: "custom",
    logo: null,
    keyRequired: false,
    address: "required",
    modelsShape: "anthropic",
    claudeAgent: "direct",
    codex: null,
    defaultModels: [],
  }),
];

const byId = new Map(API_PROVIDERS.map((definition) => [definition.id, definition]));

export const getApiProvider = (id: string | undefined): ApiProviderDefinition | undefined =>
  id === undefined ? undefined : byId.get(id);

/** The effort levels an account of this provider offers, lowest first. */
export const apiEffortLevels = (providerId: string | undefined): ReadonlyArray<string> => [
  "low",
  "medium",
  "high",
  ...(providerId === "openai" ? ["xhigh"] : providerId === "anthropic" ? ["xhigh", "max"] : []),
];

/**
 * A translated provider may cap the context below what the chosen models allow. Pi takes a limit
 * for each model, so it never needs the smallest.
 */
export const accountUsesSmallestContextWindow = (
  provider: Pick<ApiProviderDefinition, "id">,
  harness: ApiHarness,
): boolean =>
  harness !== "pi" &&
  (harness === "claudeAgent" ? provider.id !== "anthropic" : provider.id !== "openai");

/** The programs an account of this provider can run on. Pi speaks to every one of them. */
export const apiProviderHarnesses = (
  definition: Pick<ApiProviderDefinition, "claudeAgent" | "codex">,
): ReadonlyArray<ApiHarness> => [
  ...(definition.claudeAgent === null ? [] : (["claudeAgent"] as const)),
  ...(definition.codex === null ? [] : (["codex"] as const)),
  "pi",
];

export interface ApiProviderEndpoint {
  readonly provider: ApiProviderDefinition;
  /** Whose format the bridge is sent. Pi sends Codex's where the provider allows it. */
  readonly harness: ApiWireProgram;
  /** Pi is the program sending it. */
  readonly pi?: true;
  /** What the bridge speaks upstream. */
  readonly wire: "anthropic" | "responses" | "chat";
  /**
   * For that wire, with no trailing slash. The bridge adds /v1/messages (anthropic),
   * /responses (responses) or /chat/completions (chat).
   */
  readonly baseUrl: string;
  readonly modelsUrl: string;
  /** The chat completions URL, only when modelsPublic. */
  readonly probeUrl: string | null;
}

export type ApiProviderEndpointProblem =
  | "unknownProvider"
  | "harnessUnavailable"
  | "addressMissing"
  | "addressInvalid"
  | "addressNotPrivateHttp";

/** Link-local addresses answer for cloud metadata services, so no key or request goes there. */
const isMetadataHost = (hostname: string): boolean => {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (/^169\.254\./.test(host)) return true;
  if (!host.includes(":")) return false;
  // `URL` writes an IPv4-mapped address in hex: ::ffff:a9fe:xxxx.
  return /^fe[89ab][0-9a-f]:/.test(host) || /^::ffff:a9fe:/.test(host) || host === "fd00:ec2::254";
};

const trimAddress = (value: string, anthropic: boolean): string => {
  let trimmed = value.replace(/\/+$/, "");
  trimmed = trimmed.replace(/\/(chat\/completions|responses|v1\/messages|models)$/i, "");
  if (anthropic) trimmed = trimmed.replace(/\/v1$/i, "");
  return trimmed.replace(/\/+$/, "");
};

type AddressResult =
  | { readonly ok: true; readonly address: string }
  | { readonly ok: false; readonly problem: ApiProviderEndpointProblem };

const readAddress = (typed: string, anthropic: boolean): AddressResult => {
  const invalid = { ok: false, problem: "addressInvalid" } as const;
  if (!/^https?:\/\//i.test(typed) || /[?#\s\\]/.test(typed) || !URL.canParse(typed)) {
    return invalid;
  }
  const url = new URL(typed);
  if (url.username || url.password || isMetadataHost(url.hostname)) return invalid;
  if (url.protocol === "http:" && !isPrivateNetworkHost(url.hostname)) {
    return { ok: false, problem: "addressNotPrivateHttp" };
  }
  return { ok: true, address: trimAddress(`${url.origin}${url.pathname}`, anthropic) };
};

/** The only place that turns an account into addresses. */
export const resolveApiProviderEndpoint = (
  ref: { readonly id: string; readonly baseUrl?: string | undefined },
  harness: ApiHarness,
):
  | { readonly ok: true; readonly endpoint: ApiProviderEndpoint }
  | { readonly ok: false; readonly problem: ApiProviderEndpointProblem } => {
  const definition = getApiProvider(ref.id);
  if (!definition) return { ok: false, problem: "unknownProvider" };
  // Pi can send either format, and takes Codex's where the provider has a route for it.
  const program: ApiWireProgram =
    harness === "pi" ? (definition.codex === null ? "claudeAgent" : "codex") : harness;
  const route = definition[program];
  if (route === null) return { ok: false, problem: "harnessUnavailable" };
  const wire = route === "translate" ? "chat" : program === "codex" ? "responses" : "anthropic";
  const fixed = {
    chat: definition.chatBaseUrl,
    anthropic: definition.anthropicBaseUrl,
    responses: definition.responsesBaseUrl,
  }[wire];
  let baseUrl = fixed;
  // A fixed provider ignores a typed address, so its key only ever goes to the provider.
  if (definition.address !== "fixed") {
    const typed = ref.baseUrl?.trim();
    if (typed) {
      const read = readAddress(typed, wire === "anthropic");
      if (!read.ok) return read;
      baseUrl = read.address;
    }
  }
  if (!baseUrl) return { ok: false, problem: "addressMissing" };
  const modelsUrl =
    definition.modelsUrl ?? `${baseUrl}${wire === "anthropic" ? "/v1/models" : "/models"}`;
  // Vercel's gateway arrives as a custom address.
  const provider =
    URL.parse(baseUrl)?.hostname === "ai-gateway.vercel.sh"
      ? { ...definition, quirks: [...definition.quirks, "reasoning-object" as const] }
      : definition;
  return {
    ok: true,
    endpoint: {
      provider,
      harness: program,
      ...(harness === "pi" ? { pi: true as const } : {}),
      wire,
      baseUrl,
      modelsUrl,
      probeUrl: definition.modelsPublic ? `${definition.chatBaseUrl}/chat/completions` : null,
    },
  };
};

/**
 * The order of every automatic choice: the person's own sign-ins, then API accounts. Nobody should
 * start paying per request because of a default.
 */
export const ownAccountsFirst = <T>(
  accounts: ReadonlyArray<T>,
  isApiAccount: (account: T) => boolean,
): ReadonlyArray<T> => [
  ...accounts.filter((account) => !isApiAccount(account)),
  ...accounts.filter(isApiAccount),
];

/** Sign-ins whose every request is billed: API keys and cloud deployments. */
const PER_USE_AUTH_TYPES: ReadonlySet<string> = new Set([
  "apiKey",
  "amazonBedrock",
  "bedrock",
  "gcp",
  "cloudProvider",
  "gemini-api-key",
  "agent-platform",
]);

export const billsPerUse = (account: {
  readonly apiProvider?: unknown;
  readonly auth?: { readonly type?: string | undefined } | undefined;
}) => account.apiProvider !== undefined || PER_USE_AUTH_TYPES.has(account.auth?.type ?? "");
