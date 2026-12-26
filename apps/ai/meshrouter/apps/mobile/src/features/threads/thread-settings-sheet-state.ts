import { providerModelKey } from "@t3tools/client-runtime/model-ordering";
import {
  groupPickerAccounts,
  groupFavoriteModels,
  favoriteRowTarget,
} from "@t3tools/client-runtime/model-picker-accounts";
import { isProviderSnapshotPickerReady } from "@t3tools/client-runtime/state/provider-instance-display";
import type { pickerAccounts } from "../../lib/modelOptions";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

export function isCatalogModelVisible(model: ModelOption): boolean {
  return !model.isRetired || model.isUnavailable === true;
}

export function searchCatalogModels(
  groups: ReadonlyArray<ProviderGroup>,
  query: string,
  favoriteKeys: ReadonlySet<string>,
) {
  return rankModelPickerSearch(
    groups.flatMap((group) => group.models),
    query,
    (option) => ({
      driverKind: option.providerDriver,
      providerDisplayName: option.providerLabel,
      name: option.label,
      slug: option.selection.model,
      shortName: option.shortName ?? "",
      subProvider: option.subtitle,
      isFavorite: favoriteKeys.has(option.key),
    }),
  ).filter(isCatalogModelVisible);
}

export function pickerCatalog(
  groups: readonly ProviderGroup[],
  entries: ReturnType<typeof pickerAccounts>,
  activeId: ProviderInstanceId | undefined,
  last: ReadonlyMap<string, ProviderInstanceId>,
  saved: readonly { instanceId: ProviderInstanceId; slug: string }[],
) {
  const catalogs = new Map(groups.map((group) => [group.providerKey, group]));
  const accounts = entries.map((entry) => {
    const catalog = catalogs.get(entry.instanceId);
    const ready =
      entry.enabled &&
      entry.snapshot.installed &&
      entry.snapshot.auth.status !== "unauthenticated" &&
      entry.snapshot.availability !== "unavailable" &&
      isProviderSnapshotPickerReady(entry.snapshot);
    const selectable =
      ready &&
      !!catalog?.models.some(
        (model) => !model.isUnavailable && !model.isHidden && isCatalogModelVisible(model),
      );
    return { ...entry, catalog, ready, selectable };
  });
  const initial = activeId ?? accounts[0]?.instanceId;
  const providers = initial
    ? groupPickerAccounts(
        accounts,
        initial,
        last,
        (entry) => entry.ready,
        (entry) => entry.selectable,
      )
    : [];
  const byId = new Map(
    providers.flatMap((group) =>
      group.accounts.map((account) => [account.instanceId, group] as const),
    ),
  );
  const savedKeys = new Set(saved.map((model) => providerModelKey(model.instanceId, model.slug)));
  const savedSlugs = new Set(saved.map((model) => model.slug));
  const models =
    saved.length === 0
      ? []
      : groups.flatMap((group) =>
          group.models
            .filter(
              (model) =>
                savedSlugs.has(model.slug) &&
                isCatalogModelVisible(model) &&
                !group.subProviders?.some(
                  (sub) => sub.name === model.subtitle && sub.unavailableReason !== undefined,
                ),
            )
            .map((option) => ({
              instanceId: option.selection.instanceId,
              slug: option.slug,
              option,
            })),
        );
  // A saved login can be signed out and absent from the visible catalog.
  const favorites = groupFavoriteModels(
    [...models, ...saved.map((model) => ({ ...model, option: undefined }))],
    providers,
    savedKeys,
  );
  const usableIds = new Set(
    accounts.filter((entry) => entry.selectable).map((entry) => entry.instanceId),
  );
  const rows = favorites.rows.flatMap(({ groupKey, models: choices }) => {
    const available = choices.filter(
      (choice): choice is (typeof models)[number] => choice.option !== undefined,
    );
    if (!available.length) return [];
    const target = favoriteRowTarget(available, {
      activeId,
      lastId: last.get(groupKey),
      savedKeys,
      usable: (model) =>
        usableIds.has(model.instanceId) && !model.option.isUnavailable && !model.option.isHidden,
    });
    return [{ groupKey, option: target.option, options: available.map((model) => model.option) }];
  });
  return {
    providers: providers.filter((group) => group.accounts.some((entry) => entry.catalog)),
    byId,
    rows,
    keys: favorites.keys,
  };
}

export function pendingModelAfterPress(input: {
  readonly pressed: ModelOption;
  readonly pressedIsApplied: boolean;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
}): ModelOption | null {
  if (input.pressedIsApplied) {
    return null;
  }
  return input.restoreSelection
    ? { ...input.pressed, selection: input.restoreSelection(input.pressed.selection) }
    : input.pressed;
}

export function canCommitPendingModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === pending.key && !model.isUnavailable && !model.isHidden,
    ),
  );
}

export function providerSectionIsCollapsed(input: {
  readonly defaultExpanded: boolean;
  readonly hasExpansionOverride: boolean;
}): boolean {
  return input.defaultExpanded ? input.hasExpansionOverride : !input.hasExpansionOverride;
}
