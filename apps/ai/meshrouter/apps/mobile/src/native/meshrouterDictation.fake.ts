import {
  DEFAULT_DICTATION_SETTINGS,
  type DictationEvents,
  type DictationState,
  type MeshRouterDictation,
} from "./meshrouterDictation.types";

/**
 * Dictation without the native module: for tests, and where the app has none, such as Android.
 * Starts without a key, so everything keeps using the gate. Tests replace what they need.
 */
export function createFakeMeshRouterDictation(
  replace: Partial<MeshRouterDictation> = {},
  initial: Partial<DictationState> = {},
): MeshRouterDictation {
  let state: DictationState = { key: "none", settings: DEFAULT_DICTATION_SETTINGS, ...initial };
  const listeners = new Set<DictationEvents["onChange"]>();
  const change = (next: Partial<DictationState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  return {
    getState: async () => state,
    saveKey: async () => {
      change({ key: "saved" });
      return "works";
    },
    removeKey: async () => change({ key: "none" }),
    saveSettings: async (settings) => change({ settings }),
    downloadPhoneModel: () => {},
    stopPhoneModel: () => {},
    deletePhoneModel: async () => {},
    warm: () => {},
    write: async () => ({ ok: false, problem: "noKey" }),
    retone: async () => ({ ok: false, problem: "noKey" }),
    cancel: () => {},
    getHistory: async () => [],
    deleteHistory: async () => {},
    clearHistory: async () => {},
    addListener: (name, listener) => {
      if (name !== "onChange") return { remove: () => {} };
      const onChange = listener as DictationEvents["onChange"];
      listeners.add(onChange);
      return { remove: () => listeners.delete(onChange) };
    },
    ...replace,
  };
}
