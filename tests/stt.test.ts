// POST /api/stt against a real database, with a stand-in for ElevenLabs. Nothing here reaches it.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as sttRoute from "@/app/api/stt/route";
import { SESSION_COOKIE } from "@/lib/auth/request";
import { issueToken } from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";
import { MAX_AUDIO } from "@/lib/voice/stt";
import { createUser, TIMEOUT } from "./helpers/commerce";
import { createTestDb } from "./helpers/test-db";

const store = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({ getDb: () => store.db }));

const KEY = "test-key";
const HOUR = 60 * 60 * 1000;
const SAID = "do paneer tikka, peanut allergy hai";

let close: () => Promise<void>;
let session: string;
let mcp: string;
const upstream = vi.fn<typeof fetch>();
const logged = vi.fn();

beforeAll(async () => {
  const created = await createTestDb();
  store.db = created.db;
  close = created.close;
  const user = await createUser(created.db);
  session = (await issueToken(created.db, user.id, "session")).token;
  mcp = (await issueToken(created.db, user.id, "mcp")).token;
}, TIMEOUT);
afterAll(() => close?.());

beforeEach(async () => {
  // Each test starts with a full allowance.
  await (store.db as Db).delete(rateLimits);
  upstream.mockReset();
  logged.mockReset();
  upstream.mockImplementation(async () => heard(SAID));
  vi.stubGlobal("fetch", upstream);
  vi.stubEnv("ELEVENLABS_API_KEY", KEY);
  vi.spyOn(console, "error").mockImplementation(logged);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const heard = (text: string) => Response.json({ language_code: "hin", text });
const refused = (status: number) => Response.json({ detail: "no" }, { status });

const recording = (type = "audio/webm;codecs=opus", bytes = 2_000) =>
  new Blob([new Uint8Array(bytes)], { type });

function form(audio?: Blob | string) {
  const body = new FormData();
  if (audio !== undefined) body.append("audio", audio);
  return body;
}

function post(body: BodyInit = form(recording()), cookie = session) {
  return sttRoute.POST(
    new Request("http://localhost/api/stt", {
      method: "POST",
      headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
      body,
    }),
  );
}

/** What the voice service was asked. */
function asked(call = 0) {
  const [url, init] = upstream.mock.calls[call];
  return {
    url: String(url),
    headers: new Headers(init?.headers),
    form: init?.body as FormData,
  };
}

describe("who may ask", () => {
  it.each([
    ["no cookie", ""],
    ["an unknown session", "twg_nobody"],
  ])("refuses %s", async (_who, cookie) => {
    expect((await post(undefined, cookie)).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses an MCP token used as a session", async () => {
    expect((await post(undefined, mcp)).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("what may be sent", () => {
  it.each<[string, () => BodyInit]>([
    ["no file", () => form()],
    ["an empty recording", () => form(recording("audio/webm", 0))],
    ["a word where the file goes", () => form("hello")],
    ["a file that is not sound", () => form(recording("text/plain"))],
    ["JSON", () => JSON.stringify({ audio: "hello" })],
  ])("refuses %s", async (_what, body) => {
    expect((await post(body())).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses a recording that is too large", async () => {
    const response = await post(form(recording("audio/webm", MAX_AUDIO + 1)));
    expect(response.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(["audio/webm", "audio/ogg;codecs=opus", "audio/mp4", "video/webm"])(
    "takes %s",
    async (type) => {
      expect((await post(form(recording(type)))).status).toBe(200);
    },
  );
});

describe("the words", () => {
  it("are returned, never cached, from a request that names no language", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ text: SAID });
    expect(upstream).toHaveBeenCalledOnce();
    const sent = asked();
    expect(sent.url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(sent.headers.get("xi-api-key")).toBe(KEY);
    expect(sent.form.get("model_id")).toBe("scribe_v1");
    expect(sent.form.get("tag_audio_events")).toBe("false");
    expect(sent.form.has("language_code")).toBe(false);
    const file = sent.form.get("file") as File;
    expect(file.size).toBe(2_000);
    expect(file.name).toBe("speech.webm");
  });

  it("can be nothing, for a silent recording", async () => {
    upstream.mockImplementation(async () => heard("  "));
    expect(await (await post()).json()).toEqual({ text: "" });
  });

  it.each([400, 404, 422])("come from scribe_v2 if scribe_v1 is refused with %s", async (status) => {
    upstream.mockImplementationOnce(async () => refused(status));
    expect(await (await post()).json()).toEqual({ text: SAID });
    expect([asked(0), asked(1)].map((call) => call.form.get("model_id"))).toEqual([
      "scribe_v1",
      "scribe_v2",
    ]);
  });

  it("are asked for again in Hindi when they come in Urdu letters", async () => {
    upstream.mockImplementationOnce(async () => heard("مجھے پنیر چاہیے"));
    upstream.mockImplementationOnce(async () => heard("मुझे पनीर चाहिए"));
    expect(await (await post()).json()).toEqual({ text: "मुझे पनीर चाहिए" });
    expect(asked(1).form.get("language_code")).toBe("hin");
  });

  it("are not passed on if they stay in Urdu letters", async () => {
    upstream.mockImplementation(async () => heard("مجھے پنیر چاہیے"));
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ fallback: true });
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});

describe("how often", () => {
  it("writes down 30 recordings an hour for a user, then answers 429 and calls no one", async () => {
    // The middle of this hour, so the window can't turn over while the test runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Math.floor(Date.now() / HOUR) * HOUR + HOUR / 2);
    for (let i = 0; i < 30; i += 1) expect((await post()).status).toBe(200);

    const over = await post();
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBe("1800");
    expect(await over.json()).toEqual({ fallback: true });
    expect(upstream).toHaveBeenCalledTimes(30);

    const other = await createUser(store.db as Db);
    const cookie = (await issueToken(store.db as Db, other.id, "session")).token;
    expect((await post(undefined, cookie)).status).toBe(200);

    vi.setSystemTime(Date.now() + HOUR);
    expect((await post()).status).toBe(200);
  });

  it("counts nothing that could cost nothing", async () => {
    await post(form());
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    await post();
    expect(await (store.db as Db).select().from(rateLimits)).toEqual([]);
  });
});

describe("when the words can't be had", () => {
  async function fallsBack() {
    const response = await post();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ fallback: true });
    for (const [line] of logged.mock.calls) {
      expect(line).not.toContain(KEY);
      expect(line).not.toContain("paneer");
    }
  }

  it("says so without a key, and calls no one", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    await fallsBack();
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([401, 429, 500])("says so on a %s, asking once", async (status) => {
    upstream.mockImplementation(async () => refused(status));
    await fallsBack();
    expect(upstream).toHaveBeenCalledOnce();
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(new RegExp(`stt upstream ${status} scribe_v1$`)),
    );
  });

  it("says so when both models refuse", async () => {
    upstream.mockImplementation(async () => refused(400));
    await fallsBack();
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it.each<[string, () => Promise<Response>]>([
    ["an answer that is not JSON", async () => new Response("<html>")],
    ["an answer with no text", async () => Response.json({ ok: true })],
    ["a network failure", async () => Promise.reject(new TypeError("fetch failed"))],
    ["a timeout", async () => Promise.reject(new DOMException("slow", "TimeoutError"))],
  ])("says so on %s", async (_what, answer) => {
    upstream.mockImplementation(answer);
    await fallsBack();
  });
});
