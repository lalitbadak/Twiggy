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

/** Keeps each result at its own index, so one that is revised is replaced and not repeated. */
export function transcript() {
  const parts: { text: string; final: boolean }[] = [];
  return (event: Heard) => {
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      parts[i] = { text: result[0]?.transcript.trim() ?? "", final: result.isFinal };
    }
    parts.length = event.results.length;
    const said = (final: boolean) =>
      parts
        .filter((part) => part?.final === final && part.text)
        .map((part) => part.text)
        .join(" ");
    return { final: said(true), interim: said(false) };
  };
}

/** What was said after what was typed, no longer than the box takes. */
export function withSpoken(typed: string, spoken: string, longest: number): string {
  if (!spoken) return typed;
  const gap = typed && !/\s$/.test(typed) ? " " : "";
  return `${typed}${gap}${spoken}`.slice(0, longest);
}

const HINTS = new Map([
  ["not-allowed", "Microphone access is blocked. Allow it in your browser to speak."],
  ["service-not-allowed", "Microphone access is blocked. Allow it in your browser to speak."],
  ["audio-capture", "No microphone was found."],
  ["network", "Speech recognition couldn't connect. You can type your message instead."],
]);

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
    const hear = transcript();
    recognizer.lang = "en-IN";
    recognizer.interimResults = true;
    recognizer.continuous = false;
    const end = () => {
      recognizer.onresult = recognizer.onerror = recognizer.onend = null;
      events.onEnd();
    };
    recognizer.onresult = (event) => {
      const { final, interim } = hear(event);
      events.onText([final, interim].filter(Boolean).join(" "));
    };
    // "no-speech" and "aborted" are ordinary, so they say nothing. The end follows either way.
    recognizer.onerror = (event) => {
      const hint = HINTS.get(event.error);
      if (hint) events.onHint(hint);
    };
    recognizer.onend = end;
    recognizer.start();
    return {
      finish: () => quietly(() => recognizer.stop()),
      cancel: () => {
        end();
        quietly(() => recognizer.abort());
      },
    };
  } catch {
    return null;
  }
}
