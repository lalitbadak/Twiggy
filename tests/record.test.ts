// The recorder behind the mic button, with a stand-in microphone and server.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKED, NO_MIC, NOT_STARTED, NOTHING_HEARD } from "../lib/voice/listen";
import {
  LONGEST_RECORDING,
  record,
  recordingSupported,
  WAIT_FOR_TEXT,
  type RecordEvents,
} from "../lib/voice/record";

const stopTrack = vi.fn();
const microphone = { getTracks: () => [{ stop: stopTrack }] };
const getUserMedia = vi.fn();
const server = vi.fn<typeof fetch>();
const assign = vi.fn();

class Recorder {
  static isTypeSupported = (type: string) => type.startsWith("audio/webm");
  state = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType: string }) {
    this.mimeType = options?.mimeType ?? "";
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(["sound"], { type: this.mimeType }) });
      this.onstop?.();
    });
  }
}

let log: unknown[][];
const events = (): RecordEvents => ({
  onStart: () => log.push(["start"]),
  onWorking: () => log.push(["working"]),
  onText: (text) => log.push(["text", text]),
  onHint: (hint) => log.push(["hint", hint]),
  onFallback: (forMs) => log.push(["fallback", forMs]),
  onEnd: () => log.push(["end"]),
});

const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const answer = (body: unknown, status = 200, headers?: Record<string, string>) =>
  server.mockImplementation(async () => Response.json(body, { status, headers }));

/** A recording with a second of speech in it, stopped by the second press. */
async function spoken() {
  const take = record(events());
  await wait();
  await wait(1_000);
  take.finish();
  await wait();
  return take;
}

beforeEach(() => {
  vi.useFakeTimers();
  log = [];
  stopTrack.mockReset();
  assign.mockReset();
  server.mockReset();
  getUserMedia.mockReset().mockResolvedValue(microphone);
  answer({ text: " two dosas " });
  vi.stubGlobal("fetch", server);
  vi.stubGlobal("MediaRecorder", Recorder);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("window", { MediaRecorder: Recorder, location: { assign } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a recording", () => {
  it("is sent on the second press, and the words come back", async () => {
    await spoken();
    expect(log).toEqual([["start"], ["working"], ["text", "two dosas"], ["end"]]);
    expect(stopTrack).toHaveBeenCalled();
    const [url, init] = server.mock.calls[0];
    expect(url).toBe("/api/stt");
    const audio = (init?.body as FormData).get("audio") as File;
    expect(audio.type).toBe("audio/webm;codecs=opus");
    expect(audio.size).toBeGreaterThan(0);
  });

  it("is not sent when the two presses are too close for speech", async () => {
    const take = record(events());
    await wait();
    await wait(100);
    take.finish();
    await wait();
    expect(log).toEqual([["start"], ["hint", NOTHING_HEARD], ["end"]]);
    expect(server).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalled();
  });

  it("stops by itself at the longest length, and is sent", async () => {
    record(events());
    await wait();
    await wait(LONGEST_RECORDING);
    expect(server).toHaveBeenCalledOnce();
    expect(log.at(-2)).toEqual(["text", "two dosas"]);
  });

  it.each(["finish", "cancel"] as const)(
    "closes the mic that opens after %s, during the permission question",
    async (press) => {
      const take = record(events());
      take[press]();
      await wait();
      expect(log).toEqual([["end"]]);
      expect(stopTrack).toHaveBeenCalled();
      expect(server).not.toHaveBeenCalled();
    },
  );

  it("is thrown away when cancelled", async () => {
    const take = record(events());
    await wait();
    await wait(1_000);
    take.cancel();
    await wait();
    expect(log).toEqual([["start"], ["end"]]);
    expect(stopTrack).toHaveBeenCalled();
    expect(server).not.toHaveBeenCalled();
  });

  it("drops words that are on their way when cancelled", async () => {
    let signal: AbortSignal | null | undefined;
    server.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          signal = init?.signal;
          signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
        }),
    );
    const take = await spoken();
    take.cancel();
    await wait();
    expect(signal?.aborted).toBe(true);
    expect(log).toEqual([["start"], ["working"], ["end"]]);
  });
});

describe("when the mic can't be opened", () => {
  it.each([
    ["NotAllowedError", BLOCKED],
    ["NotFoundError", NO_MIC],
    ["NotReadableError", "Your microphone is in use by another app. Close it and try again."],
    ["AbortError", NOT_STARTED],
  ])("says why on %s", async (name, hint) => {
    getUserMedia.mockRejectedValue(new DOMException("", name));
    record(events());
    await wait();
    expect(log).toEqual([["hint", hint], ["end"]]);
  });
});

describe("when the words don't come", () => {
  const ending = () => log.slice(2);

  it.each([
    ["without a key", 503, undefined, 5 * 60_000],
    ["past the hour's allowance", 429, { "Retry-After": "120" }, 120_000],
  ])("asks for the browser's recognizer %s", async (_when, status, headers, forMs) => {
    answer({ fallback: true }, status, headers);
    await spoken();
    expect(ending()).toEqual([["fallback", forMs], ["end"]]);
  });

  it.each([
    ["nothing was said", { text: "" }, 200, NOTHING_HEARD],
    ["it was too long", {}, 413, "That recording is too long. Try a shorter one."],
    ["the server failed", {}, 500, "Couldn't get your words written down."],
  ])("says that %s", async (_why, body, status, hint) => {
    answer(body, status);
    await spoken();
    expect(ending()[0][1]).toContain(hint);
    expect(ending().at(-1)).toEqual(["end"]);
  });

  it("says so when the server can't be reached", async () => {
    server.mockRejectedValue(new TypeError("fetch failed"));
    await spoken();
    expect(ending()[0][1]).toContain("Couldn't get your words written down.");
  });

  it("stops waiting after a while", async () => {
    server.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
        }),
    );
    await spoken();
    await wait(WAIT_FOR_TEXT);
    expect(ending()[0][1]).toContain("Couldn't get your words written down.");
  });

  it("goes to the login page when signed out", async () => {
    answer({ error: "Sign in first." }, 401);
    await spoken();
    expect(assign).toHaveBeenCalledExactlyOnceWith("/login");
  });
});

describe("support", () => {
  it("needs a recorder and a way to the microphone", () => {
    expect(recordingSupported()).toBe(true);
    vi.stubGlobal("navigator", {});
    expect(recordingSupported()).toBe(false);
    vi.stubGlobal("window", undefined);
    expect(recordingSupported()).toBe(false);
  });
});
