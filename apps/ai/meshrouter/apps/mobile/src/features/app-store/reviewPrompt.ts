import { createReviewPrompt } from "@meshrouter/client-runtime/app-store";
import { runAtomCommand } from "@meshrouter/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as StoreReview from "expo-store-review";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { isGateApp } from "../../gate/isGateApp";

export const reviewPrompt = createReviewPrompt({
  load: () => {
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    return AsyncResult.isSuccess(preferences)
      ? (preferences.value.reviewPrompt ?? null)
      : undefined;
  },
  save: (history) => {
    void runAtomCommand(appAtomRegistry, saveMobilePreferences, { reviewPrompt: history });
  },
  requestReview: async () => {
    if (isGateApp) return;
    if (await StoreReview.isAvailableAsync()) await StoreReview.requestReview();
  },
});
