import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffectEvent } from "react";

import { startNewChatDictation, type NewChatDictationInput } from "./newChatDictation";

/**
 * Starts dictation when a new chat was opened with the mic. Call it after the voice controller,
 * which only records for a composer it already knows is focused.
 */
export function useNewChatDictation(input: NewChatDictationInput) {
  const { draftKey } = input;
  const onShown = useEffectEvent((shownKey: string | null) =>
    startNewChatDictation({ ...input, draftKey: shownKey }),
  );
  useFocusEffect(
    useCallback(() => {
      // Runs again when the draft arrives.
      onShown(draftKey);
    }, [draftKey]),
  );
}
