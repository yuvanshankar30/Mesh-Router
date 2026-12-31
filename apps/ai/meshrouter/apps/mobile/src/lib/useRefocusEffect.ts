import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Runs `effect` when the screen is focused again, not on its first focus: mounting a query already
 * fetches it when stale, and a refresh then would restart that request.
 */
export function useRefocusEffect(effect: () => void) {
  const focusedBefore = useRef(false);
  // A ref, not an effect event: React Compiler keeps this callback only without one.
  const latest = useRef(effect);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- the navigator's focus listener calls the newest one
  useLayoutEffect(() => {
    latest.current = effect;
  });
  useFocusEffect(
    useCallback(() => {
      if (focusedBefore.current) latest.current();
      focusedBefore.current = true;
    }, []),
  );
}
