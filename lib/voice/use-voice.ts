"use client";

// Voice for the Genie chat. Speaking and listening never overlap, and what is heard only ever
// reaches the message box.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { listen, recognizerClass, withSpoken, type Listening } from "./listen";
import { speaker, synthesis, type Speaker } from "./speak";

/** Support never changes while the page is open. */
const unchanging = () => () => {};
const onServer = () => false;

interface Options {
  text: string;
  setText: (text: string) => void;
  longest: number;
  /** The newest message, once it is a finished reply. */
  reply: { id: string; text: string } | undefined;
  /** It was stopped, lost or failed, so it is not read out. */
  failed: boolean;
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

export function useVoice({ text, setText, longest, reply, failed }: Options) {
  const canListen = useSyncExternalStore(
    unchanging,
    () => recognizerClass() !== undefined,
    onServer,
  );
  const canSpeak = useSyncExternalStore(unchanging, () => synthesis() !== undefined, onServer);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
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
    mic.current?.cancel();
    out.current?.say(said);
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
    stopSpeaking();
    setHint(undefined);
    mic.current = listen(Recognizer, {
      onText: (spoken) => setText(withSpoken(text, spoken, longest)),
      onHint: setHint,
      onEnd: () => {
        mic.current = null;
        setListening(false);
      },
    });
    setListening(mic.current !== null);
  }

  function toggleReplies() {
    if (replies) {
      quiet();
    } else {
      const synth = synthesis();
      if (!synth) return;
      out.current ??= speaker(synth, window.SpeechSynthesisUtterance, setSpeaking);
      // Only what arrives from now on is read.
      heard.current = id;
    }
    setReplies(!replies);
  }

  return {
    canListen,
    canSpeak,
    listening,
    speaking,
    replies,
    hint,
    toggleMic,
    toggleReplies,
    stopListening,
    stopSpeaking,
    quiet,
  };
}
