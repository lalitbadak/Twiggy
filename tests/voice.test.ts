import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  listen,
  recognizerClass,
  transcript,
  withSpoken,
  type Heard,
  type Recognizer,
  WAIT_AFTER_SPEECH,
  WAIT_FOR_END,
  WAIT_FOR_SPEECH,
} from "../lib/voice/listen";
import { player, type Audible } from "../lib/voice/player";
import { speaker, synthesis } from "../lib/voice/speak";
import { chunks, clip, forSpeech, pickVoice, speakable } from "../lib/voice/text";
import { openMic, quietOnPageHide, readAloud, voiceState } from "../lib/voice/use-voice";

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

  it("asks for one round of Indian English with live results, through any pause", () => {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events);
    const [recognizer] = made;
    expect(recognizer).toMatchObject({ lang: "en-IN", interimResults: true, continuous: true });
    expect(recognizer.start).toHaveBeenCalledOnce();
    recognizer.onresult?.(result("paneer tikka"));
    expect(events.onText).toHaveBeenLastCalledWith("paneer tikka");
    recognizer.onend?.();
    expect(events.onEnd).toHaveBeenCalledOnce();
    expect(recognizer.onresult).toBeNull();
  });

  it.each([
    ["no-speech", /didn't hear anything/],
    ["aborted", /interrupted/],
    ["language-not-supported", /failed. You can type/],
  ])("explains %s when nothing was heard", (error, hint) => {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events);
    made[0].onerror?.({ error });
    made[0].onend?.();
    expect(events.onHint).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(hint));
    expect(events.onEnd).toHaveBeenCalledOnce();
  });

  it.each(["no-speech", "aborted"])("says nothing about %s once words are in", (error) => {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events);
    made[0].onresult?.(result("dosa"));
    made[0].onerror?.({ error });
    made[0].onend?.();
    expect(events.onHint).not.toHaveBeenCalled();
    expect(events.onEnd).toHaveBeenCalledOnce();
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

describe("how a round of listening ends", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function round() {
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    const listening = listen(Fake, events)!;
    return { events, listening, recognizer: made[0] };
  }

  it("goes on through a short pause and stops after a long one", () => {
    const { events, recognizer } = round();
    recognizer.onresult?.(result("paneer tikka"));
    vi.advanceTimersByTime(WAIT_AFTER_SPEECH - 1);
    recognizer.onresult?.(result("paneer tikka and two naan"));
    vi.advanceTimersByTime(WAIT_AFTER_SPEECH - 1);
    expect(recognizer.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(recognizer.stop).toHaveBeenCalledOnce();
    recognizer.onend?.();
    expect(events.onEnd).toHaveBeenCalledOnce();
    expect(events.onHint).not.toHaveBeenCalled();
  });

  it("ends a round with nothing said, and says so", () => {
    const { events, recognizer } = round();
    vi.advanceTimersByTime(WAIT_FOR_SPEECH);
    expect(recognizer.stop).toHaveBeenCalledOnce();
    recognizer.onend?.();
    expect(events.onHint).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/didn't hear/));
    expect(events.onEnd).toHaveBeenCalledOnce();
  });

  it.each(["finish", "error"])("closes by itself when no end follows %s", (how) => {
    const { events, listening, recognizer } = round();
    if (how === "finish") listening.finish();
    else recognizer.onerror?.({ error: "audio-capture" });
    vi.advanceTimersByTime(WAIT_FOR_END);
    expect(events.onEnd).toHaveBeenCalledOnce();
    expect(events.onHint).toHaveBeenCalledOnce();
    expect(recognizer.abort).toHaveBeenCalledOnce();
    expect([recognizer.onresult, recognizer.onerror, recognizer.onend]).toEqual([null, null, null]);
  });

  it("leaves no timer behind after a cancel", () => {
    const { events, listening, recognizer } = round();
    recognizer.onresult?.(result("dosa"));
    listening.cancel();
    vi.advanceTimersByTime(60_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(recognizer.stop).not.toHaveBeenCalled();
    expect(events.onHint).not.toHaveBeenCalled();
  });
});

describe("words Android sends again", () => {
  const finals = (...said: string[]): Heard => ({
    resultIndex: 0,
    results: said.map((words) => Object.assign([{ transcript: words }], { isFinal: true })),
  });
  const event = finals("paneer", "paneer tikka", "paneer tikka and naan");

  it("are not added twice", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/141" });
    const { Fake, made } = fakeRecognizer();
    const events = listener();
    listen(Fake, events)?.finish();
    made[0].onresult?.(event);
    made[0].onend?.();
    expect(events.onText).toHaveBeenLastCalledWith("paneer tikka and naan");
  });

  it("are kept as they come on any other browser", () => {
    expect(transcript()(finals("two", "two naan")).final).toBe("two two naan");
  });
});

describe("what the natural voice is given", () => {
  it.each([
    ["**Masala Dosa** (D0606) from Dosa Corner [ID: R025] costs ₹90.", "Masala Dosa from Dosa Corner costs rupees 90."],
    ["- `D0001` Dosa\n- D0005 Idli", "Dosa. Idli."],
    ["Order id 3f2b8c1e-9d4a-4c7e-8a11-2b6f0c9d1e22 is placed.", "Order is placed."],
    ["Kadai Paneer (dish ID: D0002), confirmation_id: D0003", "Kadai Paneer, confirmation."],
    ["D0606", ""],
  ])("cleans %j", (reply, spoken) => {
    expect(forSpeech(reply)).toBe(spoken);
  });

  it("stops at the last sentence within 350 characters", () => {
    const sentence = "The paneer tikka from Spice Route is rupees 250 and arrives soon.";
    const found = forSpeech(Array.from({ length: 12 }, () => sentence).join(" "));
    expect(found.length).toBeLessThanOrEqual(350);
    expect(found).toBe(Array.from({ length: 5 }, () => sentence).join(" "));
  });

  it("stops at a word where no sentence ends late enough", () => {
    expect(clip(`Sure. ${"paneer ".repeat(80)}`)).toMatch(/^Sure\. (paneer )+paneer$/);
    expect(clip("a".repeat(500))).toHaveLength(350);
    expect(clip("Short.")).toBe("Short.");
  });
});

describe("the natural voice", () => {
  beforeEach(() => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${(made += 1)}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  let made = 0;

  const mp3 = () => new Response("sound", { headers: { "Content-Type": "audio/mpeg" } });

  /** A player with a recorded audio element, browser voice and requests. */
  function setUp(answer: () => Promise<Response> = async () => mp3(), refuses = false) {
    const audio = {
      src: "",
      onended: null as (() => void) | null,
      onerror: null as (() => void) | null,
      play: vi.fn(() => (refuses ? Promise.reject(new Error("NotAllowedError")) : Promise.resolve())),
      pause: vi.fn(),
      removeAttribute: vi.fn(() => void (audio.src = "")),
    };
    const spare = { say: vi.fn(), cancel: vi.fn(), dispose: vi.fn() };
    const sounds: string[] = [];
    const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => answer());
    vi.stubGlobal("fetch", request);
    const out = player(audio as unknown as Audible, spare, (sound) => sounds.push(sound));
    const played = () => vi.waitFor(() => expect(audio.play).toHaveBeenCalled());
    const fellBack = () => vi.waitFor(() => expect(spare.say).toHaveBeenCalled());
    return { audio, spare, sounds, request, out, played, fellBack };
  }

  it("fetches, plays and lets go of the sound", async () => {
    const { audio, spare, sounds, request, out, played } = setUp();
    out.say("Added to your cart.");
    await played();
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("/api/tts");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ text: "Added to your cart." });
    const source = audio.src;
    expect(source).toMatch(/^blob:/);
    audio.onended?.();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(source);
    expect(sounds).toEqual(["off", "loading", "playing", "off"]);
    expect(spare.say).not.toHaveBeenCalled();
  });

  it.each<[string, () => Promise<Response>]>([
    ["the server says to fall back", async () => Response.json({ fallback: true }, { status: 503 })],
    ["the request fails", async () => Promise.reject(new TypeError("offline"))],
    ["the answer is not sound", async () => Response.json({})],
  ])("uses the browser's voice when %s", async (_why, answer) => {
    const { audio, spare, out, fellBack } = setUp(answer);
    out.say("Added to your cart.");
    await fellBack();
    expect(spare.say).toHaveBeenCalledExactlyOnceWith("Added to your cart.");
    expect(audio.play).not.toHaveBeenCalled();
  });

  it("uses the browser's voice once when sound is refused", async () => {
    const { audio, spare, out, fellBack } = setUp(undefined, true);
    out.say("Added to your cart.");
    await fellBack();
    audio.onerror?.();
    expect(spare.say).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
  });

  it("drops the request on a cancel, and plays nothing that arrives late", async () => {
    let arrive: (response: Response) => void = () => {};
    const { audio, spare, sounds, request, out } = setUp(
      () => new Promise<Response>((resolve) => (arrive = resolve)),
    );
    out.say("Added to your cart.");
    out.cancel();
    expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
    arrive(mp3());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(audio.play).not.toHaveBeenCalled();
    expect(spare.say).not.toHaveBeenCalled();
    expect(sounds.at(-1)).toBe("off");
  });

  it("stops the old sound before a new reply", async () => {
    const { audio, out, played } = setUp();
    out.say("One.");
    await played();
    const first = audio.src;
    out.say("Two.");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
    await vi.waitFor(() => expect(audio.play).toHaveBeenCalledTimes(2));
    expect(audio.src).not.toBe(first);
  });

  it("gives up on a voice that never answers", async () => {
    vi.useFakeTimers();
    const { spare, request, out } = setUp();
    request.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    out.say("Added to your cart.");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(spare.say).toHaveBeenCalledOnce();
  });

  it("asks for nothing when there is nothing to say", () => {
    const { request, out } = setUp();
    out.say("🎉");
    expect(request).not.toHaveBeenCalled();
  });

  it("lets everything go when the chat closes", async () => {
    const { audio, spare, out, played } = setUp();
    out.say("One.");
    await played();
    out.dispose();
    expect(audio.pause).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
    expect(spare.dispose).toHaveBeenCalledOnce();
  });
});

describe("half duplex", () => {
  it("quietens the voice before the mic opens", () => {
    const done: string[] = [];
    const out = { current: { cancel: () => void done.push("voice off") } };
    openMic(out, () => (done.push("mic on"), null));
    expect(done).toEqual(["voice off", "mic on"]);
  });

  it("closes the mic before the voice starts", () => {
    const done: string[] = [];
    const mic = { current: { cancel: () => void done.push("mic off") } };
    const out = { current: { say: () => void done.push("voice on") } };
    readAloud(mic, out, "Hello.");
    expect(done).toEqual(["mic off", "voice on"]);
  });

  it.each([
    [true, "off", false, false, "listening"],
    [false, "playing", false, true, "speaking"],
    [false, "loading", false, false, "processing"],
    [false, "off", true, false, "processing"],
    [false, "off", false, true, "error"],
    [false, "off", false, false, "idle"],
  ] as const)("is %s, %s, busy %s, problem %s: %s", (mic, sound, busy, problem, state) => {
    expect(voiceState(mic, sound, busy, problem)).toBe(state);
  });
});
