// POST /api/tts: a reply read in a natural voice. The key stays on the server. Any trouble with
// the voice service is answered with 503, too many requests with 429, and either way the
// browser's own voice takes over.
import { z } from "zod";
import { failure, isJsonRequest, json } from "../auth/http";
import { consume, LIMITS } from "../auth/rate-limit";
import { userFromSession } from "../auth/request";
import type { Db } from "../db";
import { forSpeech } from "./text";

const DEFAULT_VOICE = "JBFqnCBsd6RMkjVDRZzb";
const MODEL = "eleven_flash_v2_5";
const TIMEOUT_MS = 8_000;
const MAX_BODY = 20_000;
/** A voice id is letters and digits. Anything else, a key put there by mistake included, would
 * end up in the address, so it is not used. */
const VOICE_ID = /^[A-Za-z0-9]{10,40}$/;

const ttsBody = z.object({ text: z.string() });

const fallback = (status = 503, headers: Record<string, string> = {}) =>
  json({ fallback: true }, status, headers);

async function textFrom(request: Request): Promise<string> {
  if (!isJsonRequest(request)) return "";
  const raw = await request.text();
  if (raw.length > MAX_BODY) return "";
  try {
    return ttsBody.safeParse(JSON.parse(raw)).data?.text ?? "";
  } catch {
    return "";
  }
}

export async function handleTts(db: Db, request: Request, requestId: string): Promise<Response> {
  const user = await userFromSession(db, request);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in first.");
  const text = forSpeech(await textFrom(request));
  if (!text) return failure(400, "INVALID_INPUT", "Send the text to read.");

  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) return fallback();
  // Counted only here, so a request that could spend nothing uses up nothing.
  const attempt = await consume(db, LIMITS.tts, user.id);
  if (!attempt.allowed) return fallback(429, { "Retry-After": String(attempt.retryAfterSeconds) });
  const chosen = process.env.ELEVENLABS_VOICE_ID?.trim();
  const voice = chosen && VOICE_ID.test(chosen) ? chosen : DEFAULT_VOICE;

  try {
    const spoken = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}`, {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: MODEL }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    if (!spoken.ok || !spoken.headers.get("content-type")?.startsWith("audio/")) {
      // The status alone: 401 is the key, 429 the rate or the quota.
      console.error(`[${requestId}] tts upstream ${spoken.status}`);
      return fallback();
    }
    const audio = await spoken.arrayBuffer();
    if (!audio.byteLength) return fallback();
    return new Response(audio, {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(`[${requestId}] tts ${error instanceof Error ? error.name : "failed"}`);
    return fallback();
  }
}
