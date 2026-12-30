import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";

import { startNewChatDictation, type NewChatDictationInput } from "./newChatDictation";

/**
 * Starts dictation when a new chat was opened with the mic. Call it after the voice controller,
 * which only records for a composer it already knows is focused.
 */
export function useNewChatDictation({ draftKey, isAvailable, start }: NewChatDictationInput) {
  useFocusEffect(
    useCallback(
      () => startNewChatDictation({ draftKey, isAvailable, start }),
      [draftKey, isAvailable, start],
    ),
  );
}
