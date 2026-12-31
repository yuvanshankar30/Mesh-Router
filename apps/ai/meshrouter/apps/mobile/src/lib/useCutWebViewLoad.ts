import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { WebViewProgressEvent } from "react-native-webview/lib/WebViewTypes";

import {
  clearCutLoad,
  endCutLoad,
  newCutLoad,
  progressCutLoad,
  startCutLoad,
} from "./cutWebViewLoad";

/**
 * Calls `onCut` when a page's download is cut after the page began to show, which
 * react-native-webview does not report on iOS. Progress then ends without the load end that
 * otherwise follows at once.
 */
export function useCutWebViewLoad(onCut: (url: string) => void) {
  const load = useRef(newCutLoad());
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- clears the pending timer when the web view goes away
  useEffect(() => () => clearCutLoad(load.current), []);
  return {
    handleLoadStart: () => startCutLoad(load.current),
    handleLoadProgress: (event: WebViewProgressEvent) => {
      if (Platform.OS === "ios") progressCutLoad(load.current, event.nativeEvent, onCut);
    },
    handleLoadEnd: (event: { readonly nativeEvent: { readonly loading: boolean } }) =>
      endCutLoad(load.current, event.nativeEvent),
  };
}
