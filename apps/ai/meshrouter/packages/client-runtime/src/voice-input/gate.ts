import { msg } from "gt-i18n";

import { translatableMessage } from "../errors/translatable.ts";
import {
  throwIfVoiceTranscriptionAborted,
  VoiceTranscriptionError,
  type VoiceTranscriptionErrorCode,
} from "./transcription.ts";

/** MeshRouter's gate sends this audio to Groq; no environment or key of the user's is involved. */
export async function transcribeWithGate(input: {
  readonly fetch: typeof globalThis.fetch;
  readonly origin: string;
  readonly audio: Uint8Array<ArrayBuffer>;
  readonly contentType: "audio/mp4" | "audio/wav" | "audio/webm" | "audio/ogg";
  readonly signal: AbortSignal;
}): Promise<string> {
  const { signal } = input;
  // Unbound: browsers refuse a `fetch` called as another object's method.
  const send = input.fetch;
  for (let retried = false; ; retried = true) {
    throwIfVoiceTranscriptionAborted(signal);
    let response: Response;
    try {
      response = await send(`${input.origin}/gate/transcribe`, {
        method: "POST",
        headers: { "content-type": input.contentType },
        body: input.audio,
        signal,
      });
    } catch (cause) {
      throwIfVoiceTranscriptionAborted(signal);
      if (!retried) continue;
      throw failure(
        "transcription-failed",
        msg("Couldn’t reach voice typing. Check your connection and try again."),
        cause,
      );
    }
    throwIfVoiceTranscriptionAborted(signal);
    if (response.status === 502 && !retried) continue;
    if (!response.ok) throw statusFailure(response.status);
    const body = (await response.json().catch(() => null)) as { text?: unknown } | null;
    throwIfVoiceTranscriptionAborted(signal);
    if (typeof body?.text !== "string") throw statusFailure(response.status);
    return body.text;
  }
}

function failure(code: VoiceTranscriptionErrorCode, message: string, cause?: unknown) {
  return new VoiceTranscriptionError({ code, ...translatableMessage(message), cause });
}

function statusFailure(status: number) {
  switch (status) {
    case 401:
      return failure("unavailable", msg("Sign in again to use voice typing."));
    case 413:
      return failure("transcription-failed", msg("This recording is too long. Try a shorter one."));
    case 415:
      return failure("transcription-failed", msg("This recording format isn’t supported."));
    case 429:
      return failure(
        "transcription-failed",
        msg("Too many voice requests. Wait a moment, then try again."),
      );
    case 502:
      return failure("transcription-failed", msg("Voice typing failed. Try again."));
    case 503:
      return failure("unavailable", msg("Voice typing isn’t available right now."));
    default:
      return failure("transcription-failed", msg("Voice transcription failed."));
  }
}
