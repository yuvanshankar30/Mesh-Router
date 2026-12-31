import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffectEvent, useRef } from "react";

/**
 * Runs `effect` when the screen is focused again, not on its first focus: mounting a query already
 * fetches it when stale, and a refresh then would restart that request.
 */
export function useRefocusEffect(effect: () => void) {
  const focusedBefore = useRef(false);
  const run = useEffectEvent(effect);
  useFocusEffect(
    useCallback(() => {
      if (focusedBefore.current) run();
      focusedBefore.current = true;
    }, []),
  );
}
