import {
  throwIfVoiceTranscriptionAborted,
  VoiceTranscriptionError,
  type PreparedVoiceTranscription,
  type VoiceTranscriber,
  type VoiceTranscriptionOptions,
} from "@meshrouter/client-runtime/voice-input";
import { translatableMessage } from "@meshrouter/client-runtime/errors";
import { msg } from "gt-react-native";

import type {
  DictationOutcome,
  DictationProblem,
  DictationState,
  MeshRouterDictation,
} from "../../native/meshrouterDictation.types";
import { dictationProblemMessage } from "./dictationMessages";
import type { MicWriter } from "./dictationState";
import { forgetPlainWords, notePlainWords } from "./plainWords";

function failure(problem: DictationProblem, waitSeconds?: number) {
  return new VoiceTranscriptionError({
    // The one code with which the recording is kept for Retry.
    code: "transcription-failed",
    ...dictationProblemMessage(problem, waitSeconds),
  });
}

/** The engine refuses more than 5 minutes, so the app's mic stops a second before. */
export function reachedDictationLimit(
  durationMillis: number,
  rawAudio: boolean,
  writer: MicWriter | null,
) {
  return !rawAudio && writer === "engine" && durationMillis >= 299_000;
}

/** With speech on the iPhone no recording may reach another writer, so this comes before any look at the key. */
function staysOnPhone({ settings, phone }: DictationState) {
  if (settings.speech !== "phone") return false;
  if (phone?.state !== "ready") throw failure("modelMissing");
  return true;
}

/**
 * The app's mic. Who writes is decided at each recording, before it starts: the iPhone's own model
 * if chosen, else Groq with the owner's key, else the website if it can write, else Apple.
 */
export function createDictationTranscriber(input: {
  readonly dictation: Pick<MeshRouterDictation, "getState" | "warm" | "write" | "cancel">;
  /** Used without a key, when the website says it can write. */
  readonly website: VoiceTranscriber;
  /** True when the website said yes, false when it did not answer. Throws when it can't write. */
  readonly askWebsite: (options: VoiceTranscriptionOptions) => Promise<boolean>;
  /** Apple's own dictation, or null where this iPhone has none. */
  readonly getApple: () => Promise<VoiceTranscriber | null>;
  readonly onWriter: (writer: MicWriter) => void;
  readonly onOutcome: (outcome: DictationOutcome) => void;
  readonly newJobId: () => string;
}): VoiceTranscriber {
  type WithoutKey = {
    readonly writer: MicWriter;
    readonly transcriber: VoiceTranscriber;
    /** Writes when Apple's dictation can't get its language. */
    readonly otherwise?: WithoutKey;
  };
  // From `check` to the `prepare` that follows it, so the website is asked once per recording.
  let chosen: WithoutKey | null = null;

  async function chooseWithoutKey(options: VoiceTranscriptionOptions): Promise<WithoutKey> {
    const website: WithoutKey = { writer: "website", transcriber: input.website };
    let refusal: unknown;
    try {
      if (await input.askWebsite(options)) return website;
    } catch (error) {
      refusal = error;
    }
    throwIfVoiceTranscriptionAborted(options.signal);
    const apple = await input.getApple();
    throwIfVoiceTranscriptionAborted(options.signal);
    if (apple) {
      const otherwise = refusal === undefined ? { otherwise: website } : {};
      return { writer: "apple", transcriber: apple, ...otherwise };
    }
    if (refusal !== undefined) throw refusal;
    // No answer and no Apple dictation here: the website is the only one left to try.
    return website;
  }

  async function prepareWithoutKey(
    { writer, transcriber, otherwise }: WithoutKey,
    options: VoiceTranscriptionOptions,
  ) {
    try {
      const prepared = await transcriber.prepare(options);
      // Apple may still have to load the language. The microphone waits for it: a failure while the
      // person talks would throw the recording away.
      if (writer === "apple") await prepared.start?.("", options);
      input.onWriter(writer);
      return { writer, prepared };
    } catch (error) {
      if (!otherwise || options.signal.aborted) throw error;
      return prepareWithoutKey(otherwise, options);
    }
  }

  return {
    async check(options) {
      throwIfVoiceTranscriptionAborted(options.signal);
      chosen = null;
      const state = await input.dictation.getState();
      throwIfVoiceTranscriptionAborted(options.signal);
      if (staysOnPhone(state)) return input.dictation.warm();
      const { key } = state;
      if (key === "unreadable") throw failure("keyUnreadable");
      if (key === "none") chosen = await chooseWithoutKey(options);
      // As early as possible, so the connection is open by the time there is sound to send.
      if (key === "saved") input.dictation.warm();
    },
    async prepare(options) {
      throwIfVoiceTranscriptionAborted(options.signal);
      // Whoever writes: only the engine's text carries a note.
      forgetPlainWords();
      const state = await input.dictation.getState();
      throwIfVoiceTranscriptionAborted(options.signal);
      const { key, settings } = state;
      let heardNothing: string | null = null;
      let takenBack: { readonly uri: string; readonly heard: string } | null = null;
      const engine: PreparedVoiceTranscription = {
        locale: "auto",
        async transcribe(uri, { signal }) {
          throwIfVoiceTranscriptionAborted(signal);
          // "Use plain words" after "Nothing to write."
          if (takenBack?.uri === uri) return takenBack.heard;
          const jobId = input.newJobId();
          const cancel = () => input.dictation.cancel(jobId);
          signal.addEventListener("abort", cancel, { once: true });
          try {
            // Retry after "Didn’t hear anything" means: send it anyway.
            const outcome = await input.dictation.write(uri, jobId, heardNothing === uri);
            throwIfVoiceTranscriptionAborted(signal);
            if (!outcome.ok && outcome.problem === "cancelled") {
              throw new VoiceTranscriptionError({
                code: "cancelled",
                message: "Voice transcription was cancelled.",
              });
            }
            input.onOutcome(outcome);
            notePlainWords(outcome, settings.tone);
            if (outcome.ok && !outcome.text && outcome.heard) {
              takenBack = { uri, heard: outcome.heard };
              throw new VoiceTranscriptionError({
                code: "nothing-to-write",
                ...translatableMessage(msg("Nothing to write.")),
              });
            }
            if (outcome.ok) return outcome.text;
            // A slip: no words gives only the short note that clears itself.
            if (outcome.problem === "tooShort") return "";
            if (outcome.problem === "heardNothing") {
              // Sent anyway and still nothing: end it, or each tap would resend the same silence.
              if (heardNothing === uri) return "";
              heardNothing = uri;
              throw new VoiceTranscriptionError({
                code: "transcription-failed",
                ...translatableMessage(
                  msg("Didn’t hear anything. Tap the mic again to send it anyway."),
                ),
              });
            }
            throw failure(outcome.problem, outcome.waitSeconds);
          } finally {
            signal.removeEventListener("abort", cancel);
          }
        },
      };
      if (!staysOnPhone(state)) {
        if (key === "none") {
          const { writer, prepared } = await prepareWithoutKey(
            chosen ?? (await chooseWithoutKey(options)),
            options,
          );
          if (writer === "apple") return prepared;
          return {
            ...prepared,
            // Retry can come after the person chose speech on the iPhone: then nothing may leave it.
            transcribe: async (uri, options) =>
              (staysOnPhone(await input.dictation.getState()) ? engine : prepared).transcribe(
                uri,
                options,
              ),
          };
        }
        if (key === "unreadable") throw failure("keyUnreadable");
      }
      input.onWriter("engine");
      return engine;
    },
  };
}
