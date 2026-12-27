// The mic for Scribe: records one message, sends it to /api/stt and hands back the words. It only
// produces text for the message box: nothing here sends a message.
import { fullLoad } from "../web/api";
import { BLOCKED, NO_MIC, NOT_STARTED, NOTHING_HEARD, type Listening } from "./listen";

/** A message is short, and every second written down costs credits. */
export const LONGEST_RECORDING = 30_000;
/** Less than this is a double press, not speech. */
export const SHORTEST_RECORDING = 500;
/** How long the words are waited for. */
export const WAIT_FOR_TEXT = 30_000;
/** Without a time from the server, Scribe is tried again after this long. */
const OFF_FOR = 5 * 60_000;
/** Chrome and Firefox make the first two, Safari the third. */
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

const BUSY_MIC = "Your microphone is in use by another app. Close it and try again.";
const TOO_LONG = "That recording is too long. Try a shorter one.";
const UNREACHED = "Couldn't get your words written down. Try again, or type your message.";

const PROBLEMS = new Map([
  ["NotAllowedError", BLOCKED],
  ["SecurityError", BLOCKED],
  ["NotFoundError", NO_MIC],
  ["NotReadableError", BUSY_MIC],
]);

export const recordingSupported = () =>
  typeof window !== "undefined" &&
  typeof window.MediaRecorder === "function" &&
  typeof navigator.mediaDevices?.getUserMedia === "function";

export interface RecordEvents {
  /** The mic is open. */
  onStart: () => void;
  /** Recording is over and the words are being fetched. */
  onWorking: () => void;
  onText: (text: string) => void;
  onHint: (hint: string) => void;
  /** Scribe can't be used for now. How long to stay off it, in milliseconds. */
  onFallback: (forMs: number) => void;
  onEnd: () => void;
}

/** Starts one recording. `finish` sends what was said, `cancel` throws it away. */
export function record(events: RecordEvents): Listening {
  const upload = new AbortController();
  let recorder: MediaRecorder | undefined;
  let stream: MediaStream | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let startedAt = 0;
  let stopping = false;
  let over = false;

  /** Closes the mic, so the browser stops showing it as in use. */
  const release = () => {
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
  };
  const end = () => {
    if (over) return;
    over = true;
    release();
    events.onEnd();
  };
  const say = (hint: string) => {
    if (over) return;
    events.onHint(hint);
    end();
  };
  const discard = () => {
    if (!recorder || recorder.state === "inactive") return;
    recorder.onstop = recorder.ondataavailable = null;
    recorder.stop();
  };

  async function send(audio: Blob) {
    const body = new FormData();
    body.append("audio", audio, "speech");
    // Not AbortSignal.any, which older iPhones lack.
    const deadline = setTimeout(() => upload.abort(), WAIT_FOR_TEXT);
    try {
      const response = await fetch("/api/stt", {
        method: "POST",
        body,
        cache: "no-store",
        signal: upload.signal,
      });
      const data: { text?: unknown; fallback?: unknown } = await response.json().catch(() => ({}));
      if (over) return;
      if (data.fallback === true) {
        const seconds = Number(response.headers.get("retry-after"));
        events.onFallback(seconds > 0 ? seconds * 1000 : OFF_FOR);
        return end();
      }
      if (response.status === 401) {
        fullLoad("/login");
        return end();
      }
      if (!response.ok) return say(response.status === 413 ? TOO_LONG : UNREACHED);
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (!text) return say(NOTHING_HEARD);
      events.onText(text);
      end();
    } catch {
      say(UNREACHED);
    } finally {
      clearTimeout(deadline);
    }
  }

  function finish() {
    if (over || stopping) return;
    stopping = true;
    clearTimeout(timer);
    // Pressed again before the mic opened: there is nothing to send.
    if (!recorder) return end();
    if (Date.now() - startedAt < SHORTEST_RECORDING) {
      discard();
      return say(NOTHING_HEARD);
    }
    recorder.stop();
  }

  async function open() {
    try {
      const opened = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Cancelled while the browser was asking for permission.
      if (over) return opened.getTracks().forEach((track) => track.stop());
      stream = opened;
      const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
      const made = new MediaRecorder(opened, mimeType ? { mimeType } : undefined);
      const parts: Blob[] = [];
      made.ondataavailable = (event) => {
        if (event.data.size) parts.push(event.data);
      };
      // Also reached if the browser stops by itself, such as when the mic is unplugged.
      made.onstop = () => {
        release();
        if (over) return;
        const audio = new Blob(parts, { type: made.mimeType || mimeType || "audio/webm" });
        if (!audio.size) return say(NOTHING_HEARD);
        events.onWorking();
        void send(audio);
      };
      made.start();
      recorder = made;
      startedAt = Date.now();
      timer = setTimeout(finish, LONGEST_RECORDING);
      events.onStart();
    } catch (error) {
      say(PROBLEMS.get((error as { name?: string } | null)?.name ?? "") ?? NOT_STARTED);
    }
  }

  void open();
  return {
    finish,
    cancel: () => {
      if (over) return;
      upload.abort();
      discard();
      end();
    },
  };
}
