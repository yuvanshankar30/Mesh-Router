import { translatableMessage } from "@meshrouter/client-runtime/errors";
import { msg } from "gt-react-native";

import type {
  DictationProblem,
  DictationState,
  PlainReason,
} from "../../native/meshrouterDictation.types";

/** Which speech-to-text the app's mic uses, as createDictationTranscriber decides it. */
export function micWriterMessage({ key, settings }: Pick<DictationState, "key" | "settings">) {
  if (settings.speech === "phone")
    return msg("The app’s mic uses the speech model on this iPhone.");
  if (key === "none")
    return msg(
      "Without a key, the app’s mic uses your website’s voice typing. If the website has none or you’re not signed in, it uses Apple’s built-in dictation, which needs iOS 26 or later.",
    );
  return msg`Voice typing uses ${{ provider: "Groq" }}.`;
}

/** What the app says when a dictation gave no text. `tooShort` is a slip: callers show nothing. */
export function dictationProblemMessage(problem: DictationProblem, waitSeconds?: number) {
  switch (problem) {
    case "noKey":
      return translatableMessage(msg("Add your Groq key in the Dictation tab."));
    case "keyUnreadable":
      return translatableMessage(
        msg("Your Groq key can’t be read right now. Unlock your iPhone and try again."),
      );
    case "badKey":
      return translatableMessage(msg("Groq refused your key. Replace it in the Dictation tab."));
    case "offline":
      return translatableMessage(msg("No internet. Try again."));
    case "lost":
      return translatableMessage(msg("The connection broke. Try another network."));
    case "blocked":
      return translatableMessage(
        msg("Groq blocked this. Turn off your VPN or check your key’s permissions."),
      );
    case "slow":
      return translatableMessage(msg("Groq took too long. Try again."));
    case "limit":
      // As the keyboard and the Watch say it: `DictationProblem.wait` in the engine.
      if (waitSeconds === undefined)
        return translatableMessage(msg("Groq’s limit is reached. Try again later."));
      if (waitSeconds < 60)
        return translatableMessage(
          msg`Groq’s limit is reached. Try again in ${{ seconds: Math.max(1, waitSeconds) }} s.`,
        );
      if (waitSeconds <= 5_400)
        return translatableMessage(
          msg`Groq’s limit is reached. Try again in ${{ minutes: Math.ceil(waitSeconds / 60) }} min.`,
        );
      return translatableMessage(
        msg`Groq’s limit is reached. Try again in ${{ hours: Math.ceil(waitSeconds / 3_600) }} h.`,
      );
    case "heardNothing":
    case "tooShort":
      return translatableMessage(msg("Didn’t hear anything."));
    case "tooLong":
      return translatableMessage(msg("This recording is too long. The limit is 5 minutes."));
    case "modelMissing":
      return translatableMessage(msg("Download the model in Dictation, or choose Groq there."));
    case "languageNotOnPhone":
      return translatableMessage(
        msg(
          "The model on this iPhone doesn’t know this language. Choose another language or Groq in Dictation.",
        ),
      );
    // The last two happen only in the keyboard, which has its own words for them.
    case "failed":
    case "keyboardTooSmall":
    case "modelStopped":
      return translatableMessage(msg("That didn’t work. Try again."));
  }
}

/** Shown beside the text when the plain words were used although the tone asked for clean-up. */
export function plainWordsMessage(reason: PlainReason) {
  switch (reason) {
    case "cleanupSlow":
      return translatableMessage(msg("Plain words used: clean-up was slow."));
    case "cleanupLimit":
      return translatableMessage(msg("Plain words used: Groq’s limit is reached."));
    case "cleanupFailed":
      return translatableMessage(msg("Plain words used: clean-up didn’t work."));
    case "cleanupOffline":
      return translatableMessage(msg("Plain words used: no internet."));
  }
}
