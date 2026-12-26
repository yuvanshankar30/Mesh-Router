import { ClientSettingsSchema, type ClientSettings } from "@t3tools/contracts/settings";

import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";

const CLIENT_SETTINGS_STORAGE_KEY = "t3code:client-settings:v1";
// Set once project folders became the default: settings are saved whole, so an older copy holds
// the old default and not a choice.
const FOLDERS_DEFAULT_KEY = "meshrouter:folders-default";

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

export function readBrowserClientSettings(): ClientSettings | null {
  if (!hasWindow()) {
    return null;
  }

  const settings = getLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, ClientSettingsSchema);
  if (window.localStorage.getItem(FOLDERS_DEFAULT_KEY) !== null) return settings;
  window.localStorage.setItem(FOLDERS_DEFAULT_KEY, "1");
  if (settings === null || settings.boringSidebarEnabled) return settings;
  const updated = { ...settings, boringSidebarEnabled: true };
  writeBrowserClientSettings(updated);
  return updated;
}

export function writeBrowserClientSettings(settings: ClientSettings): void {
  if (!hasWindow()) {
    return;
  }

  setLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, settings, ClientSettingsSchema);
}

/** Storage events fire only for other tabs' writes; a null key means storage was cleared. */
export function subscribeBrowserClientSettingsWrites(onChange: () => void): () => void {
  if (!hasWindow()) {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === CLIENT_SETTINGS_STORAGE_KEY || event.key === null) {
      onChange();
    }
  };
  const target = window;
  target.addEventListener("storage", handleStorage);
  return () => target.removeEventListener("storage", handleStorage);
}
