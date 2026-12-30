import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";

import { startNewChatDictation, type NewChatDictationInput } from "./newChatDictation";

/**
 * Starts dictation when a new chat was opened with the mic. Call it after the voice controller,
 * which only records for a composer it already knows is focused.
 */
export function useNewChatDictation({
  requestId,
  draftKey,
  isAvailable,
  start,
}: NewChatDictationInput) {
  useFocusEffect(
    useCallback(
      () => startNewChatDictation({ requestId, draftKey, isAvailable, start }),
      [requestId, draftKey, isAvailable, start],
    ),
  );
}
