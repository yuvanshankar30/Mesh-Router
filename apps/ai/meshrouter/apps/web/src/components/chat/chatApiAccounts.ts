import type {
  ProviderDriverKind,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import { useGT, useMessages } from "gt-react";
import { create } from "zustand";
import type { AppModelOption } from "../../modelSelection";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";
import { describeUnavailableInstance } from "./ModelPickerSidebar";

interface AddedAccountOffer {
  readonly instanceId: ProviderInstanceId;
  readonly name: string;
}

// A chat can unmount when it moves between the main window and a pop-out.
export const useChatApiAccounts = create<{
  readonly manualIds: Readonly<Record<string, ReadonlySet<ProviderInstanceId>>>;
  readonly offers: Readonly<Record<string, AddedAccountOffer>>;
}>(() => ({ manualIds: {}, offers: {} }));

/** Lifted only when the person picks the account or saving it fails, never by closing its offer. */
export function setAccountRequiresPick(
  chatKey: string,
  instanceId: ProviderInstanceId,
  requiresPick: boolean,
): void {
  useChatApiAccounts.setState((state) => {
    const accounts = new Set(state.manualIds[chatKey]);
    if (requiresPick) accounts.add(instanceId);
    else if (!accounts.delete(instanceId)) return state;
    const manualIds = { ...state.manualIds };
    if (accounts.size > 0) manualIds[chatKey] = accounts;
    else delete manualIds[chatKey];
    return { manualIds };
  });
}

export function offerAddedApiAccount(chatKey: string, offer: AddedAccountOffer): void {
  useChatApiAccounts.setState((state) => ({ offers: { ...state.offers, [chatKey]: offer } }));
}

export function dismissAddedApiAccount(chatKey: string): void {
  useChatApiAccounts.setState((state) => {
    if (state.offers[chatKey] === undefined) return state;
    const offers = { ...state.offers };
    delete offers[chatKey];
    return { offers };
  });
}

/** The account a chat offers, or null once it was removed again, here or in Settings. */
export function useAddedApiAccount(input: {
  readonly chatKey: string;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly savedAccounts: Readonly<Record<string, unknown>>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  readonly lockedProvider: ProviderDriverKind | null;
  readonly lockedContinuationGroupKey: string | null | undefined;
  readonly getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
}) {
  const offer = useChatApiAccounts((state) => state.offers[input.chatKey]);
  const gt = useGT();
  const m = useMessages();
  if (offer === undefined || input.savedAccounts[offer.instanceId] === undefined) return null;
  const { instanceId } = offer;
  const entry = input.entries.find((candidate) => candidate.instanceId === instanceId);
  if (entry === undefined) {
    return { instanceId, name: offer.name, model: undefined, blockReason: null };
  }
  const name = entry.displayName;
  if (!isProviderInstancePickerReady(entry)) {
    const blockReason = describeUnavailableInstance(entry, m);
    return { instanceId, name, model: undefined, blockReason };
  }
  const options = input.modelOptionsByInstance.get(instanceId);
  const model = entry.models.find((candidate) =>
    options?.some((option) => option.slug === candidate.slug && !option.isUnavailable),
  )?.slug;
  if (model === undefined) return { instanceId, name, model, blockReason: null };
  const locked =
    input.lockedProvider !== null &&
    (entry.driverKind !== input.lockedProvider ||
      (input.lockedContinuationGroupKey &&
        entry.continuationGroupKey !== input.lockedContinuationGroupKey));
  const blockReason = locked
    ? gt`${{ provider: name }} is unavailable in this chat. Start a new chat to switch providers.`
    : input.getModelDisabledReason(instanceId, model);
  return { instanceId, name, model, blockReason };
}
