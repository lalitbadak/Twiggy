// Speech to text with the browser's own recognizer. It only produces text for the message box:
// nothing here sends anything.

/** The parts of the recognizer used here. TypeScript's DOM types don't declare it. */
export interface Recognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: Heard) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface Heard {
  /** The first result that changed. Those before it are as they were. */
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

export type RecognizerClass = new () => Recognizer;

export function recognizerClass(): RecognizerClass | undefined {
  if (typeof window === "undefined") return undefined;
  const scope = window as unknown as {
    SpeechRecognition?: RecognizerClass;
    webkitSpeechRecognition?: RecognizerClass;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

/** Android Chrome can send all the words so far again with the next ones, once `repeats`. */
export function joined(parts: string[], repeats: boolean): string {
  return parts.reduce((said, next) => {
    if (!said || !next) return said || next;
    const again = repeats && `${next.toLowerCase()} `.startsWith(`${said.toLowerCase()} `);
    return again ? next : `${said} ${next}`;
  }, "");
}

/** Keeps each result at its own index, so one that is revised is replaced and not repeated. */
export function transcript(repeats = false) {
  const parts: { text: string; final: boolean }[] = [];
  return (event: Heard) => {
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      parts[i] = { text: result[0]?.transcript.trim() ?? "", final: result.isFinal };
    }
    parts.length = event.results.length;
    const said = (final: boolean) =>
      joined(
        parts.filter((part) => part?.final === final).map((part) => part.text),
        repeats,
      );
    return { final: said(true), interim: said(false) };
  };
}

/** What was said after what was typed, no longer than the box takes. */
export function withSpoken(typed: string, spoken: string, longest: number): string {
  if (!spoken) return typed;
  const gap = typed && !/\s$/.test(typed) ? " " : "";
  return `${typed}${gap}${spoken}`.slice(0, longest);
}

export const NOTHING_HEARD = "I didn't hear anything. Press the mic and try again.";
const FAILED = "Speech recognition failed. You can type your message instead.";
export const NOT_STARTED = "The microphone couldn't start. Try again, or type your message.";
export const BLOCKED = "Microphone access is blocked. Allow it in your browser to speak.";
export const NO_MIC = "No microphone was found.";

const HINTS = new Map([
  ["not-allowed", BLOCKED],
  ["service-not-allowed", BLOCKED],
  ["audio-capture", NO_MIC],
  ["network", "Speech recognition couldn't connect. You can type your message instead."],
  ["no-speech", NOTHING_HEARD],
  ["aborted", "Listening was interrupted. Press the mic to try again."],
]);
/** Once words are in the box these two are ordinary, so they say nothing. */
const ORDINARY = new Set(["no-speech", "aborted"]);

/** With nothing said, a round is ended after this long. */
export const WAIT_FOR_SPEECH = 8_000;
/** A pause this long after words ends it. A shorter one is part of the sentence. */
export const WAIT_AFTER_SPEECH = 2_500;
/** A browser that never reports the end has the round closed for it. */
export const WAIT_FOR_END = 3_000;

const onAndroid = () => typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);

export interface ListenEvents {
  /** Everything heard so far in this round. */
  onText: (spoken: string) => void;
  onHint: (hint: string) => void;
  onEnd: () => void;
}

export interface Listening {
  /** Ends the round and still takes what was said. */
  finish: () => void;
  /** Ends the round at once. Anything heard late is dropped. */
  cancel: () => void;
}

/** The browser throws if it is asked for something twice. */
function quietly(call: () => void) {
  try {
    call();
  } catch {}
}

/** Starts one round of listening, with a new recognizer. Null if the browser would not start. */
export function listen(Recognizer: RecognizerClass, events: ListenEvents): Listening | null {
  try {
    const recognizer = new Recognizer();
    const repeats = onAndroid();
    const hear = transcript(repeats);
    recognizer.lang = "en-IN";
    recognizer.interimResults = true;
    // One press takes a whole sentence, pauses and all. The timers here end the round.
    recognizer.continuous = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heard = false;
    let explained = false;
    let stopping = false;
    let over = false;
    const after = (ms: number, then: () => void) => {
      clearTimeout(timer);
      timer = setTimeout(then, ms);
    };
    const end = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      recognizer.onresult = recognizer.onerror = recognizer.onend = null;
      events.onEnd();
    };
    /** The browser's end, or the one made for it. A round with nothing in it says so. */
    const closed = () => {
      if (!over && !heard && !explained) events.onHint(NOTHING_HEARD);
      end();
    };
    const finish = () => {
      if (over || stopping) return;
      stopping = true;
      after(WAIT_FOR_END, () => {
        closed();
        quietly(() => recognizer.abort());
      });
      quietly(() => recognizer.stop());
    };
    recognizer.onresult = (event) => {
      const { final, interim } = hear(event);
      const said = joined([final, interim], repeats);
      if (!said) return;
      heard = true;
      if (!stopping) after(WAIT_AFTER_SPEECH, finish);
      events.onText(said);
    };
    recognizer.onerror = (event) => {
      if (!heard || !ORDINARY.has(event.error)) {
        explained = true;
        events.onHint(HINTS.get(event.error) ?? FAILED);
      }
      // An error ends the round, and the end is not always reported.
      finish();
    };
    recognizer.onend = closed;
    recognizer.start();
    after(WAIT_FOR_SPEECH, finish);
    return {
      finish,
      cancel: () => {
        end();
        quietly(() => recognizer.abort());
      },
    };
  } catch {
    return null;
  }
}
