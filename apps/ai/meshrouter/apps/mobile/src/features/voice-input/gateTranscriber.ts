import { translatableMessage } from "@meshrouter/client-runtime/errors";
import {
  checkGateVoice,
  throwIfVoiceTranscriptionAborted,
  transcribeWithGate,
  VoiceTranscriptionError,
  type VoiceTranscriber,
  type VoiceTranscriptionOptions,
} from "@meshrouter/client-runtime/voice-input";
import { File } from "expo-file-system";
import { msg } from "gt-react-native";

import { GATE_ORIGIN, gateFetch, gateSessionAtom } from "../../gate/session";
import { appAtomRegistry } from "../../state/atom-registry";

/** Signed out, there is no website to send audio to. */
function requireSignIn(): void {
  if (appAtomRegistry.get(gateSessionAtom).state !== "signed-out") return;
  throw new VoiceTranscriptionError({
    code: "not-set-up",
    ...translatableMessage(
      msg("Add a Groq key in Settings > Voice, or use speech on this iPhone."),
    ),
  });
}

/** True when the website said it can write, false when it did not answer. Throws when it can't. */
export async function askGateVoice({ signal }: VoiceTranscriptionOptions): Promise<boolean> {
  requireSignIn();
  return checkGateVoice({ fetch: gateFetch, origin: GATE_ORIGIN, signal });
}

/** Sends the recorder's M4A file as it is to the gate, which has Groq transcribe it. */
export const gateTranscriber: VoiceTranscriber = {
  async check(options) {
    await askGateVoice(options);
  },
  async prepare({ signal }) {
    throwIfVoiceTranscriptionAborted(signal);
    return {
      locale: "auto",
      async transcribe(uri, { signal }) {
        throwIfVoiceTranscriptionAborted(signal);
        requireSignIn();
        const audio = await new File(uri).bytes();
        if (!audio.length)
          throw new VoiceTranscriptionError({
            code: "transcription-failed",
            ...translatableMessage(msg("This recording couldn’t be read. Try recording again.")),
          });
        return transcribeWithGate({
          fetch: gateFetch,
          origin: GATE_ORIGIN,
          audio,
          contentType: "audio/mp4",
          signal,
        });
      },
    };
  },
};
