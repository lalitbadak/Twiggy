// A reply in the server's natural voice, and in the browser's own when that fails. One reply at
// a time: a new one or a cancel drops the request, the sound and the blob of the one before.
import type { Speaker } from "./speak";
import { speakable } from "./text";

export type Sound = "off" | "loading" | "playing";

/** The parts of an audio element used here. */
export type Audible = Pick<
  HTMLAudioElement,
  "src" | "play" | "pause" | "removeAttribute" | "onended" | "onerror"
>;

/** Longer than the server waits for the voice service. */
const WAIT_FOR_AUDIO = 10_000;
/** More than is ever read aloud, so a very long reply isn't sent whole. */
const LONGEST_SENT = 4_000;
/** A WAV with no samples in it. */
const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";

/** Made and played inside a click, or Safari refuses the sound that comes later. */
export function unlockedAudio(): HTMLAudioElement {
  const audio = new Audio(SILENCE);
  try {
    void audio.play().catch(() => {});
  } catch {}
  return audio;
}

export function player(
  audio: Audible,
  /** The browser's own voice, where there is one. */
  spare: Speaker | null,
  onSound: (sound: Sound) => void,
): Speaker {
  /** Raised by every cancel, so nothing late from an old reply does anything. */
  let run = 0;
  let request: AbortController | undefined;
  let url: string | undefined;

  const release = () => {
    audio.onended = audio.onerror = null;
    try {
      audio.pause();
      audio.removeAttribute("src");
    } catch {}
    if (url) URL.revokeObjectURL(url);
    url = undefined;
  };

  const cancel = () => {
    run += 1;
    request?.abort();
    request = undefined;
    release();
    spare?.cancel();
    onSound("off");
  };

  const say = (reply: string) => {
    cancel();
    if (!speakable(reply)) return;
    const mine = run;
    const abort = (request = new AbortController());
    const timer = setTimeout(() => abort.abort(), WAIT_FOR_AUDIO);
    let failed = false;
    const useSpare = () => {
      if (mine !== run || failed) return;
      failed = true;
      release();
      if (spare) spare.say(reply);
      else onSound("off");
    };

    onSound("loading");
    void (async () => {
      try {
        const response = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: reply.slice(0, LONGEST_SENT) }),
          signal: abort.signal,
        });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/")) {
          return useSpare();
        }
        const sound = await response.blob();
        if (mine !== run) return;
        url = URL.createObjectURL(sound);
        audio.src = url;
        audio.onended = () => {
          if (mine !== run) return;
          release();
          onSound("off");
        };
        audio.onerror = useSpare;
        onSound("playing");
        // Refused where the browser allows no sound yet.
        await audio.play();
      } catch {
        useSpare();
      } finally {
        clearTimeout(timer);
      }
    })();
  };

  return {
    say,
    cancel,
    dispose: () => {
      cancel();
      spare?.dispose();
    },
  };
}
