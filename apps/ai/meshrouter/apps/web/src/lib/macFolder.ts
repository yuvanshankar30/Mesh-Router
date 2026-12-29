import { isGateApp } from "../env";

/**
 * In the Mac app, on this Mac's own page, asks for a folder with the Mac's folder window. Undefined
 * anywhere else: on the website the computers are elsewhere, so a path from this Mac means nothing.
 */
export function macFolderPicker():
  | ((initialPath?: string | null) => Promise<string | null>)
  | undefined {
  const app =
    typeof window === "undefined" || isGateApp()
      ? undefined
      : window.webkit?.messageHandlers?.meshrouterPickFolder;
  if (!app) return undefined;
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WebKit's own handler, not a window
  return (initialPath) => app.postMessage(initialPath ?? null);
}
