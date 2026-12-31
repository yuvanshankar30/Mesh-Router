import type {
  ProviderDriverKind,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@meshrouter/contracts/providerUsageLimits";
import type { ServerProvider } from "@meshrouter/contracts/server";
import {
  exhaustedUsageWindow,
  planUsageWindows,
  resetCountdown,
  windowLimitsModel,
} from "@meshrouter/shared/usageLimits";
import { modelFavoriteChanges } from "@meshrouter/shared/serverSettings";
import { providerModelKey } from "./modelOrdering.ts";

interface Account {
  readonly driverKind: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId;
  readonly acpRegistryAgentId?: string | undefined;
  /** Set for an API account. */
  readonly apiProviderId?: string | undefined;
  readonly enabled: boolean;
}

export function providerGroupKey(entry: Account) {
  // An API account never joins the person's own Claude or ChatGPT accounts, and each custom
  // address is a service of its own.
  if (entry.apiProviderId?.startsWith("custom-")) return `api:instance:${entry.instanceId}`;
  if (entry.apiProviderId) return `api:${entry.apiProviderId}:${entry.driverKind}`;
  if (entry.driverKind !== "acpRegistry") return entry.driverKind;
  // Local ACP agents have no registry identity and may run unrelated executables.
  return entry.acpRegistryAgentId
    ? `acpRegistry:agent:${entry.acpRegistryAgentId}`
    : `acpRegistry:instance:${entry.instanceId}`;
}

export function groupPickerAccounts<T extends Account>(
  entries: readonly T[],
  activeId: ProviderInstanceId,
  lastByProvider: ReadonlyMap<string, ProviderInstanceId>,
  ready: (entry: T) => boolean,
  selectable: (entry: T) => boolean,
) {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const key = providerGroupKey(entry);
    const accounts = groups.get(key);
    if (accounts) accounts.push(entry);
    else groups.set(key, [entry]);
  }
  return Array.from(groups, ([key, accounts]) => {
    const usable = accounts.filter(selectable);
    const last = lastByProvider.get(key);
    const target =
      usable.find((entry) => entry.instanceId === activeId) ??
      usable.find((entry) => entry.instanceId === last && ready(entry)) ??
      usable.find(ready) ??
      usable[0] ??
      accounts.find((entry) => entry.enabled) ??
      accounts[0]!;
    return { key, accounts, target };
  });
}

interface AccountModel {
  readonly instanceId: ProviderInstanceId;
  readonly slug: string;
}

/**
 * A star belongs to the provider's model, not to one login: `keys` holds the model on every
 * account that offers it, and `rows` lists each starred model once with those accounts. The
 * star holds even when the login that saved it is signed out and offers no models.
 */
export function groupFavoriteModels<T extends AccountModel>(
  models: readonly T[],
  groups: readonly {
    readonly key: string;
    readonly accounts: readonly Pick<Account, "instanceId">[];
  }[],
  savedKeys: ReadonlySet<string>,
) {
  const groupByInstance = new Map(
    groups.flatMap((group) => group.accounts.map(({ instanceId }) => [instanceId, group] as const)),
  );
  const rows = new Map<string, { groupKey: string; models: T[]; starred: boolean }>();
  for (const model of models) {
    const group = groupByInstance.get(model.instanceId);
    const groupKey = group?.key ?? model.instanceId;
    const rowKey = JSON.stringify([groupKey, model.slug]);
    const row = rows.get(rowKey) ?? {
      groupKey,
      models: [],
      starred: (group?.accounts ?? [model]).some(({ instanceId }) =>
        savedKeys.has(providerModelKey(instanceId, model.slug)),
      ),
    };
    row.models.push(model);
    rows.set(rowKey, row);
  }
  const starred = [...rows.values()].filter((row) => row.starred);
  return {
    keys: new Set(
      starred.flatMap((row) =>
        row.models.map((model) => providerModelKey(model.instanceId, model.slug)),
      ),
    ),
    rows: starred.map(({ groupKey, models }) => ({ groupKey, models })),
  };
}

/** The account a favorite opens on: the thread's, the last picked, the starred, then any usable. */
export function favoriteRowTarget<T extends AccountModel>(
  models: readonly T[],
  options: {
    readonly activeId: ProviderInstanceId | null | undefined;
    readonly lastId: ProviderInstanceId | undefined;
    readonly savedKeys: ReadonlySet<string>;
    readonly usable: (model: T) => boolean;
  },
): T {
  const usable = models.filter(options.usable);
  const isStarred = (model: T) =>
    options.savedKeys.has(providerModelKey(model.instanceId, model.slug));
  return (
    usable.find((model) => model.instanceId === options.activeId) ??
    usable.find((model) => model.instanceId === options.lastId) ??
    usable.find(isStarred) ??
    usable[0] ??
    models.find(isStarred) ??
    models[0]!
  );
}

/** Starring saves the account shown; unstarring clears the model from every account. */
export function accountFavoriteChanges(
  providers: Parameters<typeof modelFavoriteChanges>[0],
  favorites: Parameters<typeof modelFavoriteChanges>[1],
  row: { readonly provider: ProviderInstanceId; readonly model: string },
  accountIds: readonly ProviderInstanceId[],
  favorite: boolean,
) {
  const ids = favorite ? [row.provider] : new Set([row.provider, ...accountIds]);
  return [...ids].flatMap((provider) =>
    modelFavoriteChanges(providers, favorites, { provider, model: row.model }, favorite),
  );
}

export function tightestUsageWindow(provider: ServerProvider, model: string | null, now: number) {
  const limits = provider.usageLimits;
  if (!limits || limits.unavailable || limits.needsUsageAccess) return undefined;
  const slug =
    provider.driver === "antigravity" && model
      ? (provider.models.find((entry) => entry.aliases?.includes(model))?.slug ?? model)
      : model;
  const exhausted = exhaustedUsageWindow(provider, now, slug);
  if (exhausted) return exhausted;

  const windows = planUsageWindows(provider.driver, limits.windows);
  const claudePlan =
    provider.driver === "claudeAgent" &&
    windows.some(({ id }) => id === "five_hour" || id === "seven_day");

  let tightest: ServerProviderUsageWindow | undefined;
  for (const window of windows) {
    const { id, modelIds, providerIds } = window;
    if (resetCountdown(window, now)?.kind === "now" || !windowLimitsModel(window, slug)) continue;
    if (modelIds && (!slug || !modelIds.includes(slug))) continue;
    if (providerIds && (!slug || !providerIds.includes(slug.split("/")[0]!))) continue;
    if (claudePlan && id === "monthly_spend") continue;
    if (provider.driver === "opencode" && id.startsWith("go_") && !slug?.startsWith("opencode-go/"))
      continue;
    if (provider.driver === "antigravity" && slug) {
      if (id.startsWith("3p-") && slug.startsWith("gemini-")) continue;
      if (id.startsWith("gemini-") && /^(claude|gpt)-/.test(slug)) continue;
    }
    if (provider.driver === "cursor" && slug) {
      if (id === "autoPercentUsed" && !/^(auto|default|grok|composer)/.test(slug)) continue;
      if (
        id === "totalPercentUsed" &&
        windows.some((w) => w.id === "apiPercentUsed") &&
        windows.some((w) => w.id === "autoPercentUsed")
      )
        continue;
    }
    if (!tightest || window.usedPercent > tightest.usedPercent) tightest = window;
  }
  return tightest;
}
