import {
  throwIfVoiceTranscriptionAborted,
  VoiceTranscriptionError,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import { translatableMessage } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react-native";

import type {
  DictationOutcome,
  DictationProblem,
  DictationState,
  MeshRouterDictation,
  SpeechPlace,
} from "../../native/meshrouterDictation.types";
import { dictationProblemMessage } from "./dictationMessages";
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
  key: DictationState["key"] | undefined,
  speech?: SpeechPlace,
) {
  return !rawAudio && (key === "saved" || speech === "phone") && durationMillis >= 299_000;
}

/** With speech on the iPhone no recording may reach Groq or the gate, so this comes before any look at the key. */
function staysOnPhone({ settings, phone }: DictationState) {
  if (settings.speech !== "phone") return false;
  if (phone?.state !== "ready") throw failure("modelMissing");
  return true;
}

/** The app's mic with the owner's key or the iPhone's own model. Both are looked for at each recording. */
export function createDictationTranscriber(input: {
  readonly dictation: Pick<MeshRouterDictation, "getState" | "warm" | "write" | "cancel">;
  /** Used while there is no key. */
  readonly withoutKey: VoiceTranscriber;
  readonly onOutcome: (outcome: DictationOutcome) => void;
  readonly newJobId: () => string;
}): VoiceTranscriber {
  return {
    // The gate is asked whether it can write only when it is the one that will.
    async check(options) {
      throwIfVoiceTranscriptionAborted(options.signal);
      const state = await input.dictation.getState();
      throwIfVoiceTranscriptionAborted(options.signal);
      if (staysOnPhone(state)) return input.dictation.warm();
      const { key } = state;
      if (key === "unreadable") throw failure("keyUnreadable");
      if (key === "none") await input.withoutKey.check?.(options);
      // As early as possible, so the connection is open by the time there is sound to send.
      if (key === "saved") input.dictation.warm();
    },
    async prepare(options) {
      throwIfVoiceTranscriptionAborted(options.signal);
      // Also before the gate writes: its text never carries the last note.
      forgetPlainWords();
      const state = await input.dictation.getState();
      throwIfVoiceTranscriptionAborted(options.signal);
      const { key, settings } = state;
      if (!staysOnPhone(state)) {
        if (key === "none") return input.withoutKey.prepare(options);
        if (key === "unreadable") throw failure("keyUnreadable");
      }
      let heardNothing: string | null = null;
      let takenBack: { readonly uri: string; readonly heard: string } | null = null;
      return {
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
    },
  };
}
