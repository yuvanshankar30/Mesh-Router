import { msg, type Msg } from "gt-react-native";

import {
  LONGEST_OWN_INSTRUCTIONS,
  type DictationOutcome,
  type DictationSettings,
  type DictationState,
  type KeyCheck,
  type MeshRouterDictation,
  type Tone,
} from "../../native/meshrouterDictation.types";

export interface ToneOption {
  readonly value: Tone;
  readonly label: string | Msg;
  readonly description: string | Msg;
}

export const TONE_OPTIONS: readonly ToneOption[] = [
  {
    value: "formal",
    label: msg({ context: "dictation tone" })`Formal`,
    description: msg("Full sentences. No slang, no contractions, nothing added."),
  },
  {
    value: "clean",
    label: msg({ context: "dictation tone" })`Clean`,
    description: msg("Punctuation, no “um”. Keeps your last version when you correct yourself."),
  },
  {
    value: "casual",
    label: msg({ context: "dictation tone" })`Casual`,
    description: msg("Relaxed wording, same meaning."),
  },
  {
    value: "short",
    label: msg({ context: "dictation tone" })`Short`,
    description: msg("Fewer words, same meaning."),
  },
  {
    value: "exact",
    label: msg({ context: "dictation tone" })`Exact words`,
    description: msg("Just what you said, without clean-up. Fastest."),
  },
  {
    value: "own",
    label: msg({ context: "dictation tone" })`My own instructions`,
    description: msg("You write how it should sound."),
  },
];

export const CLEAN_TONE_STARTER: string = msg(
  "Add punctuation, remove filler words like “um” and “uh”, and keep only the last version when I correct myself.",
);

export interface DictationLanguageOption {
  readonly code: string;
  readonly label: string;
}

/* oxlint-disable meshrouter/no-untranslated-copy -- each language is listed under its own name */
export const DICTATION_LANGUAGES: readonly DictationLanguageOption[] = [
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "pt", label: "Português" },
  { code: "it", label: "Italiano" },
  { code: "nl", label: "Nederlands" },
  { code: "sv", label: "Svenska" },
  { code: "pl", label: "Polski" },
  { code: "ru", label: "Русский" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "zh", label: "中文" },
  { code: "ar", label: "العربية" },
  { code: "hi", label: "हिन्दी" },
  { code: "tr", label: "Türkçe" },
  { code: "uk", label: "Українська" },
  { code: "no", label: "Norsk" },
  { code: "da", label: "Dansk" },
  { code: "fi", label: "Suomi" },
  { code: "cs", label: "Čeština" },
  { code: "el", label: "Ελληνικά" },
  { code: "he", label: "עברית" },
  { code: "vi", label: "Tiếng Việt" },
  { code: "th", label: "ไทย" },
  { code: "id", label: "Bahasa Indonesia" },
  { code: "ro", label: "Română" },
  { code: "hu", label: "Magyar" },
  { code: "ca", label: "Català" },
];
/* oxlint-enable meshrouter/no-untranslated-copy */

/** What the model on the iPhone doesn't know, of the languages above. The engine has its whole list. */
const NOT_ON_PHONE = new Set([
  "ja",
  "ko",
  "zh",
  "ar",
  "hi",
  "tr",
  "no",
  "he",
  "vi",
  "th",
  "id",
  "ca",
]);

export const isLanguageOnPhone = (code: string | undefined) => !NOT_ON_PHONE.has(code ?? "");

export function dictationLanguages(onPhone: boolean): readonly DictationLanguageOption[] {
  return onPhone
    ? DICTATION_LANGUAGES.filter(({ code }) => isLanguageOnPhone(code))
    : DICTATION_LANGUAGES;
}

/** Megabytes as the iPhone's own Settings count them. */
export const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

export interface DictationChecklist {
  /** False with speech on the iPhone: it works without a key. */
  readonly needsKey: boolean;
  readonly keyDone: boolean;
  readonly keyUnreadable: boolean;
  readonly microphoneDone: boolean;
  readonly keyboardDone: boolean;
  readonly ready: boolean;
  readonly completedCount: number;
  readonly totalCount: number;
}

export function dictationChecklist(input: {
  readonly state: DictationState;
  readonly microphoneGranted: boolean;
}): DictationChecklist {
  const needsKey = input.state.settings.speech !== "phone";
  const keyDone = input.state.key === "saved";
  const keyUnreadable = input.state.key === "unreadable";
  const microphoneDone = input.microphoneGranted;
  const keyboardDone = input.state.keyboardSeenAt !== undefined;
  const completedCount =
    (needsKey && keyDone ? 1 : 0) + (microphoneDone ? 1 : 0) + (keyboardDone ? 1 : 0);
  return {
    needsKey,
    keyDone,
    keyUnreadable,
    microphoneDone,
    keyboardDone,
    ready: (keyDone || !needsKey) && microphoneDone && keyboardDone,
    completedCount,
    totalCount: needsKey ? 3 : 2,
  };
}

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1_000;

export interface SigningExpiry {
  readonly worksUntil: number;
  readonly expiresSoon: boolean;
  readonly expired: boolean;
}

export function signingExpiry(
  worksUntil: number | undefined,
  now: number = Date.now(),
): SigningExpiry | null {
  if (worksUntil === undefined) return null;
  const remaining = worksUntil - now;
  return {
    worksUntil,
    expiresSoon: remaining <= TWO_DAYS_MS,
    expired: remaining <= 0,
  };
}

export interface KeyCheckOutcome {
  readonly check: KeyCheck;
  readonly saved: boolean;
  readonly tone: "success" | "warning" | "error";
  readonly message: string | Msg;
}

/** `xai` says the refused draft began like a key of xAI, so the message can say so. */
export function describeKeyCheck(check: KeyCheck, xai = false): KeyCheckOutcome {
  switch (check) {
    case "works":
      return {
        check,
        saved: true,
        tone: "success",
        message: msg("Works. Your key is saved."),
      };
    case "refused":
      return {
        check,
        saved: false,
        tone: "error",
        message: msg("Groq refused this key. It was not saved."),
      };
    case "notGroq":
      return {
        check,
        saved: false,
        tone: "error",
        message: xai
          ? msg("That is a key for xAI’s Grok. This app needs a key from console.groq.com.")
          : msg("That is not a Groq key. This app needs a key from console.groq.com."),
      };
    case "unchecked":
      return {
        check,
        saved: true,
        tone: "warning",
        message: msg("Couldn’t reach Groq. The key is saved, but not checked."),
      };
  }
}

export function clampOwnInstructions(text: string): string {
  return text.slice(0, LONGEST_OWN_INSTRUCTIONS);
}

export function parseWordsText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function formatWordsText(words: readonly string[]): string {
  return words.join("\n");
}

export function formatDictationDuration(totalMs: number): string {
  if (totalMs < 1_000) return `${Math.round(totalMs)} ms`;
  return `${(totalMs / 1_000).toFixed(1)} s`;
}

export function dictationLanguageLabel(code: string | undefined): string | null {
  if (!code) return null;
  return DICTATION_LANGUAGES.find((entry) => entry.code === code)?.label ?? code;
}

export async function saveDictationKey(
  client: MeshRouterDictation,
  rawKey: string,
): Promise<KeyCheckOutcome> {
  const key = rawKey.trim();
  const check = await client.saveKey(key);
  return describeKeyCheck(check, key.startsWith("xai-"));
}

export async function saveDictationSettings(
  client: MeshRouterDictation,
  current: DictationSettings,
  patch: Partial<DictationSettings>,
): Promise<DictationSettings> {
  const merged = { ...current, ...patch };
  const ownInstructions = clampOwnInstructions(merged.ownInstructions);
  const speech = merged.speech === undefined ? {} : { speech: merged.speech };
  const next: DictationSettings =
    merged.language === undefined || merged.language === ""
      ? {
          ...speech,
          tone: merged.tone,
          ownInstructions,
          words: merged.words,
          keepsHistory: merged.keepsHistory,
        }
      : {
          ...speech,
          tone: merged.tone,
          ownInstructions,
          language: merged.language,
          words: merged.words,
          keepsHistory: merged.keepsHistory,
        };
  await client.saveSettings(next);
  return next;
}

/** Turning history off also deletes the kept recording and the last text. */
export async function setDictationHistoryEnabled(
  client: MeshRouterDictation,
  current: DictationSettings,
  keepsHistory: boolean,
): Promise<DictationSettings> {
  const next = await saveDictationSettings(client, current, { keepsHistory });
  if (!keepsHistory) await client.clearHistory();
  return next;
}

/**
 * What the Try it box shows after a dictation finished: one started there replaces what it showed,
 * and one started anywhere else, such as a chat, is never shown.
 */
export function tryItOutcome(
  shown: DictationOutcome | null,
  finished: DictationOutcome | null,
  startedInTryIt: boolean,
): DictationOutcome | null {
  if (!startedInTryIt) return shown;
  return finished?.ok ? finished : null;
}
