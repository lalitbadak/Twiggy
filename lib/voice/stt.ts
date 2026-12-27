// POST /api/stt: a recording written down by ElevenLabs Scribe, in whatever mix of English and
// Hindi was spoken. The key stays on the server. Any trouble with the service is answered with
// 503, too many requests with 429, and either way the browser's own recognizer takes over.
import { failure, json } from "../auth/http";
import { consume, LIMITS } from "../auth/rate-limit";
import { userFromSession } from "../auth/request";
import type { Db } from "../db";

const UPSTREAM = "https://api.elevenlabs.io/v1/speech-to-text";
/** The second is tried only if the first is refused: ElevenLabs lists it as deprecated. */
const MODELS = ["scribe_v1", "scribe_v2"];
const TIMEOUT_MS = 20_000;
/** Half a minute of speech is well under this, and Vercel refuses a body over 4.5 MB. */
export const MAX_AUDIO = 3_000_000;
/** What a browser's recorder makes. Some call an audio-only file video. */
const AUDIO_TYPE = /^(?:audio\/(?:webm|ogg|mp4|mpeg|wav|x-m4a|aac)|video\/(?:webm|mp4))(?:;|$)/i;
const ARABIC = /\p{Script=Arabic}/u;

const fallback = (status = 503, headers: Record<string, string> = {}) =>
  json({ fallback: true }, status, headers);

async function audioFrom(request: Request): Promise<Blob | "too large" | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data")) return null;
  // The rest of the body is the form around the file.
  if (Number(request.headers.get("content-length")) > MAX_AUDIO + 10_000) return "too large";
  try {
    const audio = (await request.formData()).get("audio");
    if (!(audio instanceof Blob) || !audio.size || !AUDIO_TYPE.test(audio.type)) return null;
    return audio.size > MAX_AUDIO ? "too large" : audio;
  } catch {
    return null;
  }
}

interface Ask {
  key: string;
  audio: Blob;
  signal: AbortSignal;
  requestId: string;
  language?: string;
}

/** The words, or null if the service would not give them. */
async function transcribe({ key, audio, signal, requestId, language }: Ask) {
  const extension = audio.type.split(";")[0].split("/")[1];
  for (const model of MODELS) {
    const form = new FormData();
    form.append("file", audio, `speech.${extension}`);
    form.append("model_id", model);
    // Words only: no "(laughter)" in the message box.
    form.append("tag_audio_events", "false");
    form.append("diarize", "false");
    if (language) form.append("language_code", language);
    const response = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "xi-api-key": key },
      body: form,
      signal,
    });
    if (response.ok) {
      const data: unknown = await response.json();
      const text = (data as { text?: unknown } | null)?.text;
      return typeof text === "string" ? text.trim() : null;
    }
    // The status alone: 401 is the key, 429 the rate or the quota.
    console.error(`[${requestId}] stt upstream ${response.status} ${model}`);
    // Only a refusal of the request itself can be the model's fault.
    if (![400, 404, 422].includes(response.status)) break;
  }
  return null;
}

export async function handleStt(db: Db, request: Request, requestId: string): Promise<Response> {
  const user = await userFromSession(db, request);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in first.");
  const audio = await audioFrom(request);
  if (audio === "too large") return failure(413, "INVALID_INPUT", "That recording is too long.");
  if (!audio) return failure(400, "INVALID_INPUT", "Send a recording.");

  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) return fallback();
  // Counted only here, so a request that could spend nothing uses up nothing.
  const attempt = await consume(db, LIMITS.stt, user.id);
  if (!attempt.allowed) return fallback(429, { "Retry-After": String(attempt.retryAfterSeconds) });

  const ask = {
    key,
    audio,
    requestId,
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]),
  };
  try {
    // No language is named, so Scribe follows a speaker who switches.
    let text = await transcribe(ask);
    // Spoken Hindi can be taken for Urdu. The app reads Latin and Devanagari letters, so ask
    // once more, for Hindi.
    if (text !== null && ARABIC.test(text)) text = await transcribe({ ...ask, language: "hin" });
    return text === null || ARABIC.test(text) ? fallback() : json({ text });
  } catch (error) {
    console.error(`[${requestId}] stt ${error instanceof Error ? error.name : "failed"}`);
    return fallback();
  }
}
