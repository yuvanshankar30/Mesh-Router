/** How an API account's snapshot differs from what the Claude or Codex driver reports. */
import type { ServerApiProvider } from "@t3tools/contracts/apiProvider";
import type { ProviderInstanceConfig } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { makeUnavailableUsageLimits } from "@t3tools/provider-core/server/usageLimits";
import { getApiProvider } from "@t3tools/shared/apiProviders";
import { readCustomModelEntries } from "@t3tools/shared/model";

export const serverApiProvider = (entry: ProviderInstanceConfig): ServerApiProvider | undefined => {
  const id = entry.apiProvider?.id;
  return id === undefined ? undefined : { id, name: getApiProvider(id)?.name ?? id };
};

/** The account's models in saved order; the first is the default. No built-in ones. */
export const apiAccountModels = (
  entry: ProviderInstanceConfig,
): ReadonlyArray<ServerProviderModel> => {
  const config = entry.config as { readonly customModels?: unknown } | null | undefined;
  return readCustomModelEntries(config?.customModels).map((model, index) => ({
    slug: model.slug,
    name: model.name,
    isCustom: true,
    ...(index === 0 ? { isDefault: true } : {}),
    capabilities: { optionDescriptors: [] },
  }));
};

export const asApiAccountSnapshot = (
  snapshot: ServerProvider,
  entry: ProviderInstanceConfig,
): ServerProvider => {
  const {
    updateRequiredModels: _updateRequiredModels,
    modelsIncomplete: _modelsIncomplete,
    workspaceSnapshots,
    ...rest
  } = snapshot;
  return {
    ...rest,
    ...(entry.apiProvider ? { apiProvider: serverApiProvider(entry)! } : {}),
    models: apiAccountModels(entry),
    // Never 0%: what is left on an API key is unknown.
    usageLimits: makeUnavailableUsageLimits({
      checkedAt: snapshot.checkedAt,
      reason: "unsupported",
    }),
    // A missing or broken program keeps the CLI's own status and message.
    ...(snapshot.status === "ready"
      ? { auth: { status: "authenticated", type: "apiKey", label: "API key" } }
      : {}),
    // Its program is installed on that program's own account; there is nothing to sign in to.
    ...(snapshot.setup ? { setup: { canAuthenticate: false, canInstall: false } } : {}),
    ...(workspaceSnapshots
      ? {
          workspaceSnapshots: workspaceSnapshots.map(
            ({ models: _models, ...workspace }) => workspace,
          ),
        }
      : {}),
  };
};
