/** The add and manage forms of API accounts, shared by web and mobile. */
import {
  API_ACCOUNT_KEY_VARIABLE,
  type ApiHarness,
  type ApiProviderCheckError,
  type ApiProviderModel,
  type CheckApiProviderInput,
} from "@meshrouter/contracts/apiProvider";
import type { ManagedPolicySummary } from "@meshrouter/contracts/managedPolicy";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import {
  type ApiProviderDefinition,
  type ApiProviderEndpointProblem,
  apiProviderHarnesses,
  getApiProvider,
  resolveApiProviderEndpoint,
} from "@meshrouter/shared/apiProviders";
import { readCustomModelEntries } from "@meshrouter/shared/model";
import {
  isProviderAvailable,
  type ServerConfig,
  type ServerProvider,
} from "@meshrouter/contracts/server";
import { type M, mSource, msg, type Msg, part, plural } from "gt-i18n";

import { providerNeedsInstall } from "./providerInstall.ts";
import { isProviderCheckPending } from "./state/providerInstanceDisplay.ts";

export interface ApiAccountDraft {
  readonly providerId: string;
  readonly harness: ApiHarness;
  readonly baseUrl: string;
  /** Component state only: never stored, logged or put in a URL. */
  readonly apiKey: string;
  /** Null = follow the suggestion. */
  readonly name: string | null;
  /** The chosen models, the first one the default. */
  readonly models: ReadonlyArray<ApiProviderModel>;
  /** Ids the last check listed. A chosen model that is not one of them was typed by hand. */
  readonly listed: ReadonlyArray<string>;
}

export type ApiAccountCheck =
  | { readonly state: "idle" }
  | { readonly state: "checking"; readonly requestId: number }
  | {
      readonly state: "ok";
      readonly models: ReadonlyArray<ApiProviderModel>;
      readonly keyChecked: boolean;
    }
  | {
      readonly state: "failed";
      readonly reason: ApiProviderCheckError["reason"];
      readonly detail: string;
    };

export const API_PROVIDER_GROUPS: ReadonlyArray<{
  readonly id: ApiProviderDefinition["group"];
  /** Resolve it before showing it. */
  readonly label: string | Msg;
}> = [
  { id: "popular", label: msg("Popular") },
  { id: "open", label: msg("Open models") },
  { id: "local", label: msg("On this computer") },
  { id: "custom", label: msg("Custom") },
];

/** Whether a computer's server can run an API account on Pi. An older one has no such field. */
export const apiAccountsRunOnPi = (
  config: Pick<ServerConfig, "environment"> | null | undefined,
): boolean => config?.environment.capabilities.apiAccountsOnPi === true;

/** The programs to offer for a new or saved account, on a computer that may not know Pi. */
export const apiAccountHarnesses = (
  providerId: string,
  onPi: boolean,
): ReadonlyArray<ApiHarness> => {
  const provider = getApiProvider(providerId);
  if (!provider) return [];
  return apiProviderHarnesses(provider).filter((harness) => harness !== "pi" || onPi);
};

/** The program a new account starts on. */
export const defaultApiHarness = (providerId: string, onPi: boolean): ApiHarness => {
  const provider = getApiProvider(providerId);
  if (onPi && provider?.suggestedHarness) return provider.suggestedHarness;
  return provider?.claudeAgent === null ? "codex" : "claudeAgent";
};

/** The program a saved account runs on. */
export const apiHarnessOfAccount = (driver: string): ApiHarness =>
  driver === "codex" || driver === "pi" ? driver : "claudeAgent";

export const newApiAccountDraft = (providerId: string, onPi = false): ApiAccountDraft => {
  const provider = getApiProvider(providerId);
  return {
    providerId,
    harness: defaultApiHarness(providerId, onPi),
    // Local programs have a usual address, which the person can change.
    baseUrl: provider?.address === "editable" ? (provider.chatBaseUrl ?? "") : "",
    apiKey: "",
    name: null,
    models: [],
    listed: [],
  };
};

const typedAddress = (draft: Pick<ApiAccountDraft, "providerId" | "baseUrl">) => {
  const baseUrl = draft.baseUrl.trim();
  return getApiProvider(draft.providerId)?.address !== "fixed" && baseUrl ? { baseUrl } : {};
};

export const apiAccountCheckInput = (
  draft: Pick<ApiAccountDraft, "providerId" | "harness" | "baseUrl" | "apiKey">,
): CheckApiProviderInput => ({
  type: "new",
  providerId: draft.providerId,
  harness: draft.harness,
  apiKey: draft.apiKey.trim(),
  ...typedAddress(draft),
});

/** The provider's known models that the list has. Nothing else is ticked in advance. */
export const preselectedModels = (
  providerId: string,
  found: ReadonlyArray<ApiProviderModel>,
): ReadonlyArray<ApiProviderModel> =>
  (getApiProvider(providerId)?.defaultModels ?? []).flatMap(
    (id) => found.find((model) => model.id === id) ?? [],
  );

export type ApiModelChoice = Pick<ApiAccountDraft, "providerId" | "models" | "listed">;

/**
 * The choice after a check that found models. Another address or key can offer other models, so
 * one that was listed before and is not now is unticked. One typed by hand stays.
 */
export const withFoundModels = <A extends ApiModelChoice>(
  choice: A,
  found: ReadonlyArray<ApiProviderModel>,
): A => {
  if (found.length === 0) return choice;
  const now = new Map(found.map((model) => [model.id, model]));
  const before = new Set(choice.listed);
  const models = choice.models.flatMap(
    (model) => now.get(model.id) ?? (before.has(model.id) ? [] : model),
  );
  return {
    ...choice,
    models: models.length > 0 ? models : preselectedModels(choice.providerId, found),
    listed: [...now.keys()],
  };
};

const addressMessage = (problem: ApiProviderEndpointProblem, resolve: M): string | null => {
  switch (problem) {
    case "addressMissing":
      return resolve(msg("Enter an address."));
    case "addressInvalid":
      return resolve(msg("Enter an http or https address without a username, password or query."));
    case "addressNotPrivateHttp":
      return resolve(msg("Use https for an address outside your own network."));
    default:
      return null;
  }
};

export const apiAccountProblems = (
  draft: ApiAccountDraft,
  check: ApiAccountCheck,
  addAnyway: boolean,
  resolve: M = mSource,
): {
  readonly address: string | null;
  readonly key: string | null;
  readonly models: string | null;
  readonly canSave: boolean;
} => {
  const provider = getApiProvider(draft.providerId);
  const resolved = resolveApiProviderEndpoint(
    { id: draft.providerId, ...typedAddress(draft) },
    draft.harness,
  );
  const address = resolved.ok ? null : addressMessage(resolved.problem, resolve);
  const missingKey = provider?.keyRequired === true && draft.apiKey.trim() === "";
  const key = missingKey
    ? resolve(msg("Enter an API key."))
    : check.state === "failed" && check.reason === "badKey"
      ? apiAccountCheckMessage({ providerId: draft.providerId, hasKey: true }, check, resolve)
      : null;
  // The check's own message says when none were found.
  const models = draft.models.length > 0 ? null : resolve(msg("Choose at least one model."));
  const passed =
    check.state === "ok" ||
    (addAnyway &&
      check.state === "failed" &&
      (check.reason === "unreachable" || check.reason === "timeout"));
  return {
    address,
    key,
    models,
    canSave: resolved.ok && !missingKey && draft.models.length > 0 && passed,
  };
};

export const apiAccountCheckMessage = (
  account: { readonly providerId: string; readonly hasKey: boolean },
  check: ApiAccountCheck,
  resolve: M = mSource,
): string | null => {
  const provider = getApiProvider(account.providerId);
  const name = provider?.name ?? account.providerId;
  if (check.state === "idle") return null;
  if (check.state === "checking") {
    return account.hasKey
      ? resolve(msg("Checking the key..."))
      : resolve(msg("Checking the connection..."));
  }
  if (check.state === "ok") {
    if (!check.keyChecked && account.hasKey) {
      return resolve(msg("Connected. The key gets its first test when you send a message."));
    }
    const count = check.models.length;
    if (count === 0) {
      return resolve(msg("No models that can use tools were found. Add one by ID."));
    }
    if (!account.hasKey) {
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`Connected. ${{ count }} model found.`,
            other: part`Connected. ${{ count }} models found.`,
          },
        )}`,
      );
    }
    return resolve(
      msg`${plural(
        { count },
        {
          one: part`Key works. ${{ count }} model found.`,
          other: part`Key works. ${{ count }} models found.`,
        },
      )}`,
    );
  }
  switch (check.reason) {
    case "badKey":
      return resolve(msg`${{ name }} rejected this key. Check it and try again.`);
    case "missingKey":
      return resolve(msg`Add an API key for ${{ name }}.`);
    case "unreachable":
      return provider?.address === "fixed"
        ? resolve(
            msg`Couldn't reach ${{ name }}. Check the computer's internet connection, or try again later.`,
          )
        : resolve(msg`Couldn't reach ${{ name }}. Check the address and that it is running.`);
    case "timeout":
      return resolve(msg`${{ name }} took too long to answer.`);
    case "rateLimited":
      return resolve(msg`${{ name }} is limiting requests right now. Wait a moment and try again.`);
    case "badReply":
      return resolve(msg`${{ name }} returned a reply MeshRouter couldn't read.`);
    case "notFound":
      return resolve(msg("That API account no longer exists."));
    case "blockedByPolicy":
      return resolve(msg("Your organization's provider policy turns off API providers."));
    default:
      return check.detail;
  }
};

/**
 * "api-openrouter-4k2m9xq7". Never the same twice: a removed account's chats still name its id, and
 * must not carry on with whatever account is added next.
 */
export const newApiAccountId = (draft: Pick<ApiAccountDraft, "providerId">): ProviderInstanceId =>
  ProviderInstanceId.make(
    // oxlint-disable-next-line effecttsgo/global-random -- built in a click handler; the phone has no global crypto
    `api-${draft.providerId}-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`,
  );

/** "OpenRouter", then "OpenRouter 2", by the names in use now. */
export const suggestedApiAccountName = (
  draft: Pick<ApiAccountDraft, "providerId">,
  instances: Readonly<Record<string, ProviderInstanceConfig>> | undefined,
): string => {
  const name = getApiProvider(draft.providerId)?.name ?? draft.providerId;
  const used = new Set(Object.values(instances ?? {}).map((instance) => instance.displayName));
  let number = 1;
  let candidate = name;
  while (used.has(candidate)) candidate = `${name} ${++number}`;
  return candidate;
};

/**
 * The rows of a model list. `kept` is what the list already showed that no check found: saved or
 * typed models, which stay when unticked so that they can be ticked again.
 */
export const apiModelRows = (
  kept: ReadonlyArray<ApiProviderModel>,
  chosen: ReadonlyArray<ApiProviderModel>,
  found: ReadonlyArray<ApiProviderModel>,
): {
  readonly kept: ReadonlyArray<ApiProviderModel>;
  readonly all: ReadonlyArray<ApiProviderModel>;
} => {
  const keptIds = new Set(kept.map((model) => model.id));
  const foundIds = new Set(found.map((model) => model.id));
  const next = [...kept, ...chosen.filter((model) => !keptIds.has(model.id))];
  return { kept: next, all: [...next.filter((model) => !foundIds.has(model.id)), ...found] };
};

const modelFields = (models: ReadonlyArray<ApiProviderModel>) => ({
  customModels: models.map((model) => ({ slug: model.id, name: model.name })),
  modelInfo: Object.fromEntries(
    models.flatMap(({ id, contextWindow, images }) =>
      contextWindow === undefined && images === undefined
        ? []
        : [
            [
              id,
              {
                ...(contextWindow === undefined ? {} : { contextWindow }),
                ...(images === undefined ? {} : { images }),
              },
            ] as const,
          ],
    ),
  ),
});

const keyVariables = (apiKey: string) =>
  apiKey.trim() ? [{ name: API_ACCOUNT_KEY_VARIABLE, value: apiKey.trim(), sensitive: true }] : [];

/** The server sets the folder and launch settings, so none are sent. */
export const newApiAccountInstance = (
  draft: ApiAccountDraft,
  name: string,
): ProviderInstanceConfig => {
  const { customModels, modelInfo } = modelFields(draft.models);
  const displayName = name.trim() || getApiProvider(draft.providerId)?.name;
  return {
    driver: ProviderDriverKind.make(draft.harness),
    ...(displayName ? { displayName } : {}),
    enabled: true,
    usageAccess: "allowed",
    apiProvider: { id: draft.providerId, ...typedAddress(draft), modelInfo },
    environment: keyVariables(draft.apiKey),
    config: { customModels },
  };
};

export const withApiAccountKey = (
  instance: ProviderInstanceConfig,
  apiKey: string,
): ProviderInstanceConfig => ({ ...instance, environment: keyVariables(apiKey) });

const configRecord = (instance: ProviderInstanceConfig): Readonly<Record<string, unknown>> =>
  instance.config !== null && typeof instance.config === "object"
    ? (instance.config as Readonly<Record<string, unknown>>)
    : {};

/** A saved account's models with what is known about them, the default first. */
export const apiAccountModelsOf = (
  instance: ProviderInstanceConfig,
): ReadonlyArray<ApiProviderModel> =>
  readCustomModelEntries(configRecord(instance).customModels).map((model) => ({
    id: model.slug,
    name: model.name,
    ...instance.apiProvider?.modelInfo?.[model.slug],
  }));

/** The models of a form that edits a saved account, which were listed when they were chosen. */
export const savedApiModelChoice = (instance: ProviderInstanceConfig): ApiModelChoice => {
  const models = apiAccountModelsOf(instance);
  return {
    providerId: instance.apiProvider?.id ?? "",
    models,
    listed: models.map((model) => model.id),
  };
};

/** Leaves the redacted key as it is, so the saved one stays and open chats keep running. */
export const withApiAccountModels = (
  instance: ProviderInstanceConfig,
  models: ReadonlyArray<ApiProviderModel>,
): ProviderInstanceConfig => {
  const { customModels, modelInfo } = modelFields(models);
  return {
    ...instance,
    ...(instance.apiProvider ? { apiProvider: { ...instance.apiProvider, modelInfo } } : {}),
    config: { ...configRecord(instance), customModels },
  };
};

/** The key is entered again: a saved key is only sent to the address it was saved for. */
export const withApiAccountAddress = (
  instance: ProviderInstanceConfig,
  baseUrl: string,
  apiKey: string,
): ProviderInstanceConfig => {
  if (!instance.apiProvider) return instance;
  const { baseUrl: _baseUrl, ...ref } = instance.apiProvider;
  const address = baseUrl.trim();
  return {
    ...withApiAccountKey(instance, apiKey),
    apiProvider: { ...ref, ...(address ? { baseUrl: address } : {}) },
  };
};

/**
 * The same account on another program: name, key and models stay. The last program's own settings
 * are left behind, which the server makes sure of too.
 */
export const withApiAccountHarness = (
  instance: ProviderInstanceConfig,
  harness: ApiHarness,
): ProviderInstanceConfig => ({
  ...instance,
  driver: ProviderDriverKind.make(harness),
  config: { customModels: configRecord(instance).customModels ?? [] },
});

/** False when the administrator limits providers, which also turns API accounts off. */
export const apiAccountsAllowed = (policy: ManagedPolicySummary | undefined): boolean =>
  policy?.limits?.providers?.allowedDrivers === undefined;

/** A custom address is a service of its own, so its account's name says which one. */
export const apiServiceName = (
  apiProvider: { readonly id: string; readonly name: string },
  accountName: string,
): string => (apiProvider.id.startsWith("custom-") ? accountName : apiProvider.name);

/** The program an API account runs on. */
export const apiProgramName = (driver: string): string =>
  driver === "codex" ? "Codex" : driver === "pi" ? "Pi" : "Claude Code";

/** Whether an API account's program was looked for and is not on its computer. */
export const isApiProgramMissing = (provider: ServerProvider): boolean =>
  provider.apiProvider !== undefined &&
  provider.enabled &&
  !provider.installed &&
  isProviderAvailable(provider) &&
  !isProviderCheckPending(provider);

export const apiProgramMissingText = (driver: string, resolve: M = mSource): string =>
  resolve(msg`This account runs on ${{ program: apiProgramName(driver) }}, which isn't installed.`);

/** The program's own account, which can install what an API account is missing. */
export const apiProgramInstaller = (
  provider: ServerProvider,
  providers: ReadonlyArray<ServerProvider>,
): ServerProvider | undefined =>
  isApiProgramMissing(provider)
    ? providers.find(
        (candidate) =>
          candidate.driver === provider.driver &&
          candidate.apiProvider === undefined &&
          providerNeedsInstall(candidate),
      )
    : undefined;

export const apiHarnessLabel = (
  driver: ProviderDriverKind | ApiHarness,
  resolve: M = mSource,
): string =>
  resolve(
    driver === "codex"
      ? msg("through Codex")
      : driver === "pi"
        ? msg("through Pi")
        : msg("through Claude Code"),
  );
