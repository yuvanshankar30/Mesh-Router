/** In the order shown. */
export const TONES = ["formal", "clean", "casual", "short", "exact", "own"] as const;
export type Tone = (typeof TONES)[number];

export const LONGEST_OWN_INSTRUCTIONS = 1_000;

export interface DictationSettings {
  readonly tone: Tone;
  readonly ownInstructions: string;
  /** Two-letter code; left out for automatic. */
  readonly language?: string | undefined;
  /** One line each: `Kubernetes`, or `cooper netties = Kubernetes`. */
  readonly words: readonly string[];
  readonly keepsHistory: boolean;
}

export const DEFAULT_DICTATION_SETTINGS: DictationSettings = {
  tone: "formal",
  ownInstructions: "",
  words: [],
  keepsHistory: false,
};

export interface DictationState {
  /** "unreadable" is not "none": the iPhone can't read its Keychain now. */
  readonly key: "saved" | "none" | "unreadable";
  readonly settings: DictationSettings;
  /** Milliseconds since 1970. Left out until the keyboard has run with Full Access. */
  readonly keyboardSeenAt?: number | undefined;
  /** Milliseconds since 1970: the earliest end of the app's and keyboard's signing. Left out without one. */
  readonly worksUntil?: number | undefined;
}

/**
 * works: saved. refused: not saved, an earlier key stays. notGroq: not sent and not saved, such as
 * xAI's "xai-…". unchecked: saved, but Groq couldn't be asked.
 */
export type KeyCheck = "works" | "refused" | "notGroq" | "unchecked";

export type DictationProblem =
  | "noKey"
  | "keyUnreadable"
  | "badKey"
  | "offline"
  | "slow"
  | "limit"
  | "heardNothing"
  | "tooShort"
  | "tooLong"
  | "failed";
export type PlainReason = "cleanupSlow" | "cleanupLimit" | "cleanupFailed";

export type DictationOutcome =
  | {
      readonly ok: true;
      readonly text: string;
      /** The words before clean-up. */
      readonly heard: string;
      readonly plainBecause?: PlainReason | undefined;
      readonly totalMs: number;
    }
  | { readonly ok: false; readonly problem: "cancelled" }
  | {
      readonly ok: false;
      readonly problem: DictationProblem;
      /** Only with "limit", when Groq said. */
      readonly waitSeconds?: number | undefined;
    };

export interface SavedDictation {
  readonly id: string;
  readonly text: string;
  /** Milliseconds since 1970. */
  readonly at: number;
}

export type DictationEvents = {
  readonly onStage: (event: {
    readonly jobId: string;
    readonly stage: "preparing" | "speech" | "cleanUp";
  }) => void;
  /** The key, settings, history or keyboard mark changed, also when the keyboard did it. */
  readonly onChange: () => void;
};

/** The engine in `modules/meshrouter-dictation`. It has no way to read the key back. */
export interface MeshRouterDictation {
  getState(): Promise<DictationState>;
  saveKey(key: string): Promise<KeyCheck>;
  /** Also deletes the kept recording. */
  removeKey(): Promise<void>;
  saveSettings(settings: DictationSettings): Promise<void>;
  /** Opens the connection to Groq. Call when a recording starts. */
  warm(): void;
  /** Never rejects for a reason the person should read: that is `ok: false`. The caller owns the file. */
  write(uri: string, jobId: string, evenIfQuiet: boolean): Promise<DictationOutcome>;
  /** The same words once more, in the tone saved now. */
  retone(heard: string, jobId: string): Promise<DictationOutcome>;
  /** The job then resolves as "cancelled". */
  cancel(jobId: string): void;
  /** Newest first. */
  getHistory(): Promise<readonly SavedDictation[]>;
  deleteHistory(id: string): Promise<void>;
  /** Also deletes the kept recording and the last text. */
  clearHistory(): Promise<void>;
  addListener<Name extends keyof DictationEvents>(
    name: Name,
    listener: DictationEvents[Name],
  ): { remove(): void };
}
