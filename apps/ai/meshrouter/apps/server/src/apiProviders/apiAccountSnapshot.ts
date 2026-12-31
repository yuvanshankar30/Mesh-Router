/** How an API account's snapshot differs from what the program's driver reports. */
import type { ServerApiProvider } from "@meshrouter/contracts/apiProvider";
import type { ProviderOptionDescriptor } from "@meshrouter/contracts/model";
import type { ProviderInstanceConfig } from "@meshrouter/contracts/providerInstance";
import type { ServerProvider, ServerProviderModel } from "@meshrouter/contracts/server";
import { makeUnavailableUsageLimits } from "@meshrouter/provider-core/server/usageLimits";
import { apiEffortLevels, getApiProvider } from "@meshrouter/shared/apiProviders";
import { readCustomModelEntries } from "@meshrouter/shared/model";

import { apiHarnessOf } from "./problems.ts";

export const serverApiProvider = (entry: ProviderInstanceConfig): ServerApiProvider | undefined => {
  const id = entry.apiProvider?.id;
  return id === undefined ? undefined : { id, name: getApiProvider(id)?.name ?? id };
};

const EFFORT_LABELS: Readonly<Record<string, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

// What each program's driver reads the picked level from.
const EFFORT_OPTION_IDS = { claudeAgent: "effort", codex: "reasoningEffort", pi: "thinking" };

// The model lists don't say which models reason, so every one gets the control. "default" is
// never sent to the provider.
const effortDescriptor = (entry: ProviderInstanceConfig): ProviderOptionDescriptor => ({
  id: EFFORT_OPTION_IDS[apiHarnessOf(entry.driver) ?? "claudeAgent"],
  label: "Reasoning",
  type: "select",
  currentValue: "default",
  options: [
    // No `isDefault`: the pickers would add a "Default" badge to the option named Default.
    { id: "default", label: "Default" },
    ...apiEffortLevels(entry.apiProvider?.id).map((id) => ({ id, label: EFFORT_LABELS[id] ?? id })),
  ],
});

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
    capabilities: { optionDescriptors: [effortDescriptor(entry)] },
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
