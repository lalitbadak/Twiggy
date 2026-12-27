// Text to speech with the browser's own voices.
import { chunks, pickVoice, speakable } from "./text";

export function synthesis(): SpeechSynthesis | undefined {
  if (typeof window === "undefined" || !window.speechSynthesis) return undefined;
  return typeof window.SpeechSynthesisUtterance === "function"
    ? window.speechSynthesis
    : undefined;
}

export interface Speaker {
  /** Reads this aloud, in place of anything still being read. */
  say: (reply: string) => void;
  cancel: () => void;
  dispose: () => void;
}

export function speaker(
  synth: SpeechSynthesis,
  Utterance: typeof SpeechSynthesisUtterance,
  onSpeaking: (speaking: boolean) => void,
): Speaker {
  /** Raised by every cancel, so a late callback from an old reply does nothing. */
  let run = 0;
  let voice: SpeechSynthesisVoice | undefined;
  // Held here, or Chrome may discard an utterance and never report its end.
  const held: { utterance?: SpeechSynthesisUtterance } = {};

  // Voices load after the page does, so this is tried again until one is found.
  const choose = () => {
    try {
      voice = pickVoice(synth.getVoices());
    } catch {}
  };
  choose();
  synth.addEventListener?.("voiceschanged", choose);

  const cancel = () => {
    run += 1;
    held.utterance = undefined;
    try {
      synth.cancel();
    } catch {}
    onSpeaking(false);
  };

  const say = (reply: string) => {
    cancel();
    const queue = chunks(speakable(reply));
    const mine = run;
    const next = (at: number) => {
      if (mine !== run) return;
      if (at >= queue.length) return onSpeaking(false);
      try {
        const utterance = new Utterance(queue[at]);
        if (!voice) choose();
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        }
        utterance.onend = () => next(at + 1);
        utterance.onerror = () => {
          if (mine === run) onSpeaking(false);
        };
        held.utterance = utterance;
        onSpeaking(true);
        synth.speak(utterance);
      } catch {
        onSpeaking(false);
      }
    };
    next(0);
  };

  return {
    say,
    cancel,
    dispose: () => {
      synth.removeEventListener?.("voiceschanged", choose);
      cancel();
    },
  };
}
