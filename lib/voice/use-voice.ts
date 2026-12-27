"use client";

// Voice for the Genie chat. Speaking and listening never overlap, and what is heard only ever
// reaches the message box.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { listen, NOT_STARTED, recognizerClass, withSpoken, type Listening } from "./listen";
import { player, unlockedAudio, type Sound } from "./player";
import { speaker, synthesis, type Speaker } from "./speak";

/** Support never changes while the page is open. */
const unchanging = () => () => {};
/** The server can't know, so nothing is called unsupported until the browser has said. */
const unknown = () => undefined;
const canPlay = () => typeof window.Audio === "function" || synthesis() !== undefined;

interface Options {
  text: string;
  setText: (text: string) => void;
  longest: number;
  /** The newest message, once it is a finished reply. */
  reply: { id: string; text: string } | undefined;
  /** It was stopped, lost or failed, so it is not read out. */
  failed: boolean;
  /** Genie is working on a reply. */
  busy: boolean;
}

export type VoiceState = "idle" | "listening" | "processing" | "speaking" | "error";

/** One state at a time. `openMic` and `readAloud` keep the mic and the voice apart. */
export function voiceState(
  listening: boolean,
  sound: Sound,
  busy: boolean,
  problem: boolean,
): VoiceState {
  if (listening) return "listening";
  if (sound === "playing") return "speaking";
  if (sound === "loading" || busy) return "processing";
  return problem ? "error" : "idle";
}

/** The mic opens only once the voice is quiet. */
export function openMic(
  out: { current: Pick<Speaker, "cancel"> | null },
  start: () => Listening | null,
): Listening | null {
  out.current?.cancel();
  return start();
}

/** The voice starts only once the mic is closed, so Genie never hears itself. */
export function readAloud(
  mic: { current: Pick<Listening, "cancel"> | null },
  out: { current: Pick<Speaker, "say"> | null },
  reply: string,
): void {
  mic.current?.cancel();
  out.current?.say(reply);
}

/**
 * A reload or a sign-out leaves without unmounting anything, and speech can outlast the page.
 * Returns the way to stop watching.
 */
export function quietOnPageHide(
  page: EventTarget,
  mic: { current: Pick<Listening, "cancel"> | null },
  out: { current: Pick<Speaker, "cancel"> | null },
): () => void {
  // Cancelled, not disposed: a page restored from the back cache can still speak.
  const quiet = () => {
    mic.current?.cancel();
    out.current?.cancel();
  };
  page.addEventListener("pagehide", quiet);
  return () => page.removeEventListener("pagehide", quiet);
}

export function useVoice({ text, setText, longest, reply, failed, busy }: Options) {
  const canListen = useSyncExternalStore<boolean | undefined>(
    unchanging,
    () => recognizerClass() !== undefined,
    unknown,
  );
  const canSpeak = useSyncExternalStore<boolean | undefined>(unchanging, canPlay, unknown);
  const [listening, setListening] = useState(false);
  const [sound, setSound] = useState<Sound>("off");
  const [replies, setReplies] = useState(false);
  const [hint, setHint] = useState<string>();
  const mic = useRef<Listening | null>(null);
  const out = useRef<Speaker | null>(null);
  /** The last reply read out or passed over, so none is read twice and no old one at all. */
  const heard = useRef<string>(undefined);

  const id = reply?.id;
  const said = reply?.text;
  useEffect(() => {
    if (failed) out.current?.cancel();
    if (id === undefined || said === undefined) return;
    if (failed) heard.current = id;
    if (!replies || id === heard.current) return;
    heard.current = id;
    readAloud(mic, out, said);
  }, [id, said, failed, replies]);

  useEffect(() => {
    const unwatch = quietOnPageHide(window, mic, out);
    return () => {
      unwatch();
      mic.current?.cancel();
      out.current?.dispose();
      out.current = null;
    };
  }, []);

  /** Typing takes over from the microphone, so it can't overwrite an edit. */
  function stopListening() {
    mic.current?.cancel();
    setHint(undefined);
  }

  function stopSpeaking() {
    out.current?.cancel();
  }

  function quiet() {
    stopListening();
    stopSpeaking();
  }

  function toggleMic() {
    if (mic.current) return mic.current.finish();
    const Recognizer = recognizerClass();
    if (!Recognizer) return;
    setHint(undefined);
    mic.current = openMic(out, () =>
      listen(Recognizer, {
        onText: (spoken) => setText(withSpoken(text, spoken, longest)),
        onHint: setHint,
        onEnd: () => {
          mic.current = null;
          setListening(false);
        },
      }),
    );
    setListening(mic.current !== null);
    if (!mic.current) setHint(NOT_STARTED);
  }

  function toggleReplies() {
    if (replies) {
      quiet();
    } else {
      if (!out.current) {
        const synth = synthesis();
        const spare = synth
          ? speaker(synth, window.SpeechSynthesisUtterance, (on) =>
              setSound(on ? "playing" : "off"),
            )
          : null;
        out.current =
          typeof window.Audio === "function" ? player(unlockedAudio(), spare, setSound) : spare;
      }
      if (!out.current) return;
      // Only what arrives from now on is read.
      heard.current = id;
    }
    setReplies(!replies);
  }

  const state = voiceState(listening, sound, busy, hint !== undefined);

  return {
    canListen,
    canSpeak,
    state,
    listening,
    /** A reply is being fetched or played, so there is something to stop. */
    speaking: sound !== "off",
    replies,
    hint,
    toggleMic,
    toggleReplies,
    stopListening,
    stopSpeaking,
    quiet,
  };
}
