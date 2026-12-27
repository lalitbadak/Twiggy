import { afterEach, describe, expect, it, vi } from "vitest";
import {
  listen,
  recognizerClass,
  transcript,
  withSpoken,
  type Heard,
  type Recognizer,
} from "../lib/voice/listen";
import { speaker, synthesis } from "../lib/voice/speak";
import { chunks, pickVoice, speakable } from "../lib/voice/text";
import { quietOnPageHide } from "../lib/voice/use-voice";

afterEach(() => vi.unstubAllGlobals());

describe("what a reply sounds like", () => {
  it.each([
    ["**Masala Dosa** is *crispy* and `veg`", "Masala Dosa is crispy and veg."],
    ["__Bold__ and _italic_ and ~~gone~~", "Bold and italic and gone."],
    ["## Your options\n- Dosa ₹90\n* Idli ₹ 60", "Your options. Dosa rupees 90. Idli rupees 60."],
    ["> + Thali ₹1,250!", "Thali rupees 1,250!"],
    ["Great choice 🌶️🍛 👨‍👩‍👧 !", "Great choice!"],
    ["[the menu](https://example.com/menu) has it", "the menu has it."],
    ["See https://example.com/orders/12, then www.example.in.", "See, then."],
    ["| Dish | Price |\n|---|:--:|\n| Dosa | ₹90 |", "Dish, Price. Dosa, rupees 90."],
    ["  Too    many\n\n\n   spaces  ", "Too many. spaces."],
    ["ठीक है।", "ठीक है।"],
  ])("cleans %j", (reply, spoken) => {
    expect(speakable(reply)).toBe(spoken);
  });

  it.each([
    "",
    "   \n\n ",
    "*** --- ###",
    "😀🎉",
    "![](",
    "[]()",
    "\uD800",
    "_".repeat(20_000),
    " ".repeat(20_000),
    "[".repeat(5_000),
    "www.".repeat(5_000),
    "\n".repeat(20_000),
  ])("takes odd input without a crash (%#)", (reply) => {
    const started = performance.now();
    expect(() => chunks(speakable(reply))).not.toThrow();
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("the pieces a long reply is read in", () => {
  const sentence = "The paneer tikka from Spice Route is rupees 250 and arrives in 30 minutes.";

  it("keeps each under the limit and loses no words", () => {
    const reply = Array.from({ length: 6 }, () => sentence).join(" ");
    const found = chunks(reply);
    expect(reply.length).toBeGreaterThan(200);
    expect(found.length).toBeGreaterThan(1);
    for (const piece of found) expect(piece.length).toBeLessThanOrEqual(170);
    expect(found.join(" ")).toBe(reply);
    // Whole sentences, where they fit.
    expect(found[0]).toBe(`${sentence} ${sentence}`);
  });

  it("breaks a long sentence at a space, and a very long word anywhere", () => {
    const words = "paneer ".repeat(60).trim();
    const broken = chunks(words);
    for (const piece of broken) expect(piece.length).toBeLessThanOrEqual(170);
    expect(broken.join(" ")).toBe(words);
    expect(chunks("a".repeat(400)).map((piece) => piece.length)).toEqual([170, 170, 60]);
  });

  it("doesn't break at a decimal point", () => {
    expect(chunks("Rated 4.5 today.", 12)).toEqual(["Rated 4.5", "today."]);
  });

  it.each(["", "   "])("makes nothing of %j", (text) => {
    expect(chunks(text)).toEqual([]);
  });
});

describe("the voice picked", () => {
  const voice = (name: string, lang: string) => ({ name, lang });
  const plain = voice("Microsoft Heera", "en-IN");
  const google = voice("Google English India", "en_IN");
  const natural = voice("Microsoft Neerja Online (Natural)", "en-IN");
  const american = voice("Google US English", "en-US");

  it.each([
    ["a Google en-IN one", [american, plain, google], google],
    ["a natural en-IN one", [american, plain, natural], natural],
    ["any en-IN one", [american, plain], plain],
    ["the browser's default otherwise", [american, voice("Google हिन्दी", "hi-IN")], undefined],
    ["the default with no voices", [], undefined],
  ])("is %s", (_name, voices, picked) => {
    expect(pickVoice(voices)).toBe(picked);
  });
});

describe("what was heard", () => {
  const event = (resultIndex: number, ...results: [string, boolean][]): Heard => ({
    resultIndex,
    results: results.map(([said, isFinal]) => Object.assign([{ transcript: said }], { isFinal })),
  });

  it("replaces a result that is revised, so no word is repeated", () => {
    const hear = transcript();
    expect(hear(event(0, ["paneer", false]))).toEqual({ final: "", interim: "paneer" });
    expect(hear(event(0, ["paneer tikka", true]))).toEqual({ final: "paneer tikka", interim: "" });
    expect(hear(event(1, ["paneer tikka", true], [" and naan", false]))).toEqual({
      final: "paneer tikka",
      interim: "and naan",
    });
  });

  it("keeps an unchanged result that comes before the changed one", () => {
    const hear = transcript();
    hear(event(0, ["two", false], ["dosa", false]));
    expect(hear(event(1, ["two", false], ["dosas", false]))).toEqual({
      final: "",
      interim: "two dosas",
    });
    expect(hear(event(0, ["to dosas", true]))).toEqual({ final: "to dosas", interim: "" });
  });

  it.each<[string, string, string]>([
    ["", "dosa", "dosa"],
    ["add two", "dosa", "add two dosa"],
    ["add two ", "dosa", "add two dosa"],
    ["add two", "", "add two"],
  ])("adds %j and %j as %j", (typed, spoken, result) => {
    expect(withSpoken(typed, spoken, 1000)).toBe(result);
  });

  it("is cut to what the box takes", () => {
    expect(withSpoken("a".repeat(999), "dosa", 1000)).toHaveLength(1000);
  });
});

/** A recognizer the test drives by hand. */
function fakeRecognizer(broken: { make?: boolean; start?: boolean; end?: boolean } = {}) {
  const made: Fake[] = [];
  class Fake implements Recognizer {
    lang = "";
    interimResults = false;
    continuous = true;
    onresult: Recognizer["onresult"] = null;
    onerror: Recognizer["onerror"] = null;
    onend: Recognizer["onend"] = null;
    start = vi.fn(() => {
      if (broken.start) throw new Error("InvalidStateError");
    });
    stop = vi.fn(() => {
      if (broken.end) throw new Error("InvalidStateError");
    });
    abort = vi.fn(() => {
      if (broken.end) throw new Error("InvalidStateError");
    });
    constructor() {
      if (broken.make) throw new Error("no");
      made.push(this);
    }
  }
  return { Fake, made };
}

const listener = () => ({ onText: vi.fn(), onHint: vi.fn(), onEnd: vi.fn() });
const result = (said: string): Heard => ({
  resultIndex: 0,
  results: [Object.assign([{ transcript: said }], { isFinal: false })],
});

describe("listening", () => {
  it("is found under either name, and not at all without a browser", () => {
    expect(recognizerClass()).toBeUndefined();
    const { Fake } = fakeRecognizer();
    vi.stubGlobal("window", { webkitSpeechRecognition: Fake });
    expect(recognizerClass()).toBe(Fake);
    vi.stubGlobal("window", {});
    expect(recognizerClass()).toBeUndefined();
  });

  it("asks for one round of Indian English with live results", () => {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events);
    const [recognizer] = made;
    expect(recognizer).toMatchObject({ lang: "en-IN", interimResults: true, continuous: false });
    expect(recognizer.start).toHaveBeenCalledOnce();
    recognizer.onresult?.(result("paneer tikka"));
    expect(events.onText).toHaveBeenLastCalledWith("paneer tikka");
    recognizer.onend?.();
    expect(events.onEnd).toHaveBeenCalledOnce();
    expect(recognizer.onresult).toBeNull();
  });

  it.each(["no-speech", "aborted"])("says nothing about %s", (error) => {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events);
    made[0].onerror?.({ error });
    expect(events.onHint).not.toHaveBeenCalled();
  });

  it.each([
    ["not-allowed", /blocked/],
    ["service-not-allowed", /blocked/],
    ["audio-capture", /No microphone/],
    ["network", /couldn't connect. You can type/],
  ])("explains %s", (error, hint) => {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events);
    made[0].onerror?.({ error });
    expect(events.onHint).toHaveBeenCalledWith(expect.stringMatching(hint));
  });

  it("goes back to idle after a network error", () => {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events);
    const [recognizer] = made;
    recognizer.onerror?.({ error: "network" });
    recognizer.onend?.();
    expect(events.onHint).toHaveBeenCalledOnce();
    expect(events.onEnd).toHaveBeenCalledOnce();
    expect(events.onText).not.toHaveBeenCalled();
    expect([recognizer.onresult, recognizer.onerror, recognizer.onend]).toEqual([null, null, null]);
  });

  it("finishes by taking what was said, and cancels by dropping what comes late", () => {
    const { Fake, made } = fakeRecognizer();
    const finished = listener();
    listen(Fake, finished)?.finish();
    expect(made[0].stop).toHaveBeenCalledOnce();
    made[0].onresult?.(result("dosa"));
    expect(finished.onText).toHaveBeenCalledWith("dosa");

    const cancelled = listener();
    listen(Fake, cancelled)?.cancel();
    expect(made[1].abort).toHaveBeenCalledOnce();
    expect(cancelled.onEnd).toHaveBeenCalledOnce();
    expect([made[1].onresult, made[1].onerror, made[1].onend]).toEqual([null, null, null]);
  });

  it("never throws, whatever the browser does", () => {
    for (const fails of [{ make: true }, { start: true }]) {
      expect(listen(fakeRecognizer(fails).Fake, listener())).toBeNull();
    }
    const round = listen(fakeRecognizer({ end: true }).Fake, listener());
    expect(() => {
      round?.finish();
      round?.finish();
      round?.cancel();
      round?.cancel();
    }).not.toThrow();
  });
});

interface Spoken {
  text: string;
  lang?: string;
  voice?: unknown;
  onend?: () => void;
  onerror?: () => void;
}

/** A synthesizer that records what it is given and ends nothing until the test says so. */
function fakeSynth(voices: { name: string; lang: string }[] = []) {
  const queue: Spoken[] = [];
  const listeners = new Set<() => void>();
  const synth = {
    speak: vi.fn((utterance: Spoken) => void queue.push(utterance)),
    cancel: vi.fn(),
    getVoices: () => voices,
    addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
  };
  class Utterance implements Spoken {
    constructor(public text: string) {}
  }
  const speaking = vi.fn();
  const out = speaker(
    synth as unknown as SpeechSynthesis,
    Utterance as unknown as typeof SpeechSynthesisUtterance,
    speaking,
  );
  return { out, synth, queue, voices, listeners, speaking };
}

describe("speaking", () => {
  const long = Array.from({ length: 6 }, (_, i) => `Option ${i} is a paneer dish for ₹250.`);

  it("is off without a browser that can", () => {
    expect(synthesis()).toBeUndefined();
    vi.stubGlobal("window", {});
    expect(synthesis()).toBeUndefined();
    vi.stubGlobal("window", { speechSynthesis: {} });
    expect(synthesis()).toBeUndefined();
    vi.stubGlobal("window", { speechSynthesis: {}, SpeechSynthesisUtterance: class {} });
    expect(synthesis()).toBeDefined();
  });

  it("reads a long reply one piece after another", () => {
    const { out, queue, speaking } = fakeSynth();
    out.say(long.join("\n"));
    expect(queue).toHaveLength(1);
    expect(speaking).toHaveBeenLastCalledWith(true);
    for (let i = 0; i < queue.length; i += 1) queue[i].onend?.();
    expect(queue.length).toBeGreaterThan(1);
    expect(queue.map((said) => said.text).join(" ")).toBe(speakable(long.join("\n")));
    expect(speaking).toHaveBeenLastCalledWith(false);
  });

  it("stays quiet after a cancel, even if the old piece reports its end late", () => {
    const { out, synth, queue, speaking } = fakeSynth();
    out.say(long.join("\n"));
    out.cancel();
    queue[0].onend?.();
    expect(queue).toHaveLength(1);
    expect(synth.cancel).toHaveBeenCalled();
    expect(speaking).toHaveBeenLastCalledWith(false);
  });

  it("drops an old reply for a new one", () => {
    const { out, queue } = fakeSynth();
    out.say(long.join("\n"));
    out.say("Added to your cart.");
    queue[0].onend?.();
    expect(queue.map((said) => said.text).at(-1)).toBe("Added to your cart.");
    expect(queue).toHaveLength(2);
  });

  it("uses an Indian voice, even one that loads late", () => {
    const { out, queue, voices, listeners } = fakeSynth();
    out.say("Hello.");
    expect(queue[0].voice).toBeUndefined();
    expect(queue[0].lang).toBeUndefined();
    voices.push({ name: "Google English India", lang: "en-IN" });
    for (const changed of listeners) changed();
    out.say("Hello again.");
    expect(queue[1]).toMatchObject({ lang: "en-IN", voice: voices[0] });
    out.dispose();
    expect(listeners.size).toBe(0);
  });

  it("says nothing for an empty reply", () => {
    const { out, synth } = fakeSynth();
    out.say("");
    out.say("🎉");
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it("never throws, whatever the browser does", () => {
    const { out, synth, queue, speaking } = fakeSynth();
    synth.speak.mockImplementationOnce(() => {
      throw new Error("no");
    });
    expect(() => out.say("Hello.")).not.toThrow();
    expect(speaking).toHaveBeenLastCalledWith(false);
    synth.cancel.mockImplementation(() => {
      throw new Error("no");
    });
    synth.getVoices = () => {
      throw new Error("no");
    };
    expect(() => out.say("Hello.")).not.toThrow();
    queue.at(-1)?.onerror?.();
    expect(speaking).toHaveBeenLastCalledWith(false);
    expect(() => out.dispose()).not.toThrow();
  });
});

describe("leaving the page", () => {
  /** The chat listening and reading aloud, and a page that can be hidden. */
  function inUse() {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    const speech = fakeSynth();
    speech.out.say("Here are two options. ".repeat(20));
    speech.synth.cancel.mockClear();
    const page = new EventTarget();
    const unwatch = quietOnPageHide(
      page,
      { current: listen(Fake, events) },
      { current: speech.out },
    );
    const hide = () => page.dispatchEvent(new Event("pagehide"));
    return { ...speech, recognizer: made[0], events, unwatch, hide };
  }

  it("stops the microphone and the voice", () => {
    const { recognizer, events, synth, queue, speaking, hide } = inUse();
    hide();
    expect(recognizer.abort).toHaveBeenCalledOnce();
    expect(events.onEnd).toHaveBeenCalledOnce();
    expect(recognizer.onresult).toBeNull();
    expect(synth.cancel).toHaveBeenCalledOnce();
    expect(speaking).toHaveBeenLastCalledWith(false);
    queue[0].onend?.();
    expect(queue).toHaveLength(1);
  });

  it("leaves the voice usable for a page restored from the back cache", () => {
    const { out, queue, listeners, hide } = inUse();
    hide();
    out.say("Welcome back.");
    expect(queue.at(-1)?.text).toBe("Welcome back.");
    expect(listeners.size).toBe(1);
  });

  it("stops watching when the chat closes", () => {
    const { recognizer, synth, unwatch, hide } = inUse();
    unwatch();
    hide();
    expect(recognizer.abort).not.toHaveBeenCalled();
    expect(synth.cancel).not.toHaveBeenCalled();
  });

  it("does nothing when neither was started", () => {
    const page = new EventTarget();
    quietOnPageHide(page, { current: null }, { current: null });
    expect(() => page.dispatchEvent(new Event("pagehide"))).not.toThrow();
  });
});
