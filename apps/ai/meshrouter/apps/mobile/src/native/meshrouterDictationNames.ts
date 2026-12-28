/**
 * The names the config plugins and the app share with Swift. Twin of
 * `modules/meshrouter-dictation/ios/Engine/DictationNames.swift`. Imports nothing, so
 * `app.config.ts` can read it.
 */
export const DICTATION_MODULE = "MeshRouterDictation";
export const KEYBOARD_TARGET = "MeshRouterKeyboard";
/** The keyboard's `NSExtensionPrincipalClass`. */
export const KEYBOARD_CLASS = "KeyboardViewController";
/** Where the owner gets a key. */
export const GROQ_KEYS_URL = "https://console.groq.com/keys";

export const dictationIds = (appId: string) => ({
  keyboard: `${appId}.keyboard`,
  watch: `${appId}.watchkitapp`,
  /** Also the Keychain access group of the key. */
  appGroup: `group.${appId}`,
});
