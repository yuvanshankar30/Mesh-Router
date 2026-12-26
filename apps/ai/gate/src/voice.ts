import { LIMITS } from "./config.ts";
import { json } from "./http.ts";

const GROQ = "https://api.groq.com/openai/v1/audio/transcriptions";
const MODEL = "whisper-large-v3-turbo";
/** Groq tells formats apart by file name. */
const FORMATS: Record<string, string> = {
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
};

type Segment = { text?: string; no_speech_prob?: number; avg_logprob?: number };

/** The body, or null once it is larger than `max`. */
async function readUpTo(request: Request, max: number): Promise<Blob | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Blob(parts);
}

/** Silence makes Whisper invent words ("Thank you."). Its own doubts about them are the sign. */
export function spokenText(result: { text?: string; segments?: Segment[] }): string {
  if (!result.segments?.length) return (result.text ?? "").trim();
  return result.segments
    .filter((part) => !((part.no_speech_prob ?? 0) > 0.6 && (part.avg_logprob ?? 0) < -0.6))
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

/** Speech to text with Groq. The apps never see the key, and nothing said is stored or logged. */
export async function transcribe(request: Request, key: string): Promise<Response> {
  const type = (request.headers.get("content-type") ?? "").split(";", 1)[0]?.trim().toLowerCase();
  const extension = FORMATS[type ?? ""];
  if (!type || !extension) return json(415, { error: "unsupported_audio" });
  const audio = await readUpTo(request, LIMITS.voiceBytes);
  if (!audio) return json(413, { error: "too_large" });
  if (audio.size === 0) return json(200, { text: "" });

  const form = new FormData();
  form.set("model", MODEL);
  form.set("response_format", "verbose_json");
  form.set("temperature", "0");
  form.set("file", new File([audio], `speech.${extension}`, { type }));
  let response: Response;
  try {
    response = await fetch(GROQ, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return json(502, { error: "voice_failed" });
  }
  if (!response.ok) {
    await response.body?.cancel();
    console.error("voice_error", response.status);
    if (response.status === 429) return json(429, { error: "slow_down" });
    if (response.status === 413) return json(413, { error: "too_large" });
    if (response.status === 401 || response.status === 403)
      return json(503, { error: "voice_unavailable" });
    return json(502, { error: "voice_failed" });
  }
  try {
    return json(200, { text: spokenText(await response.json()) });
  } catch {
    return json(502, { error: "voice_failed" });
  }
}
