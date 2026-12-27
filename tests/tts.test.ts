// POST /api/tts against a real database, with a stand-in for ElevenLabs. Nothing here reaches it.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as ttsRoute from "@/app/api/tts/route";
import { SESSION_COOKIE } from "@/lib/auth/request";
import { issueToken } from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";
import { createUser, TIMEOUT } from "./helpers/commerce";
import { createTestDb } from "./helpers/test-db";

const store = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({ getDb: () => store.db }));

const DEFAULT_VOICE = "JBFqnCBsd6RMkjVDRZzb";
const KEY = "test-key";
const HOUR = 60 * 60 * 1000;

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
  upstream.mockImplementation(async () => mp3());
  vi.stubGlobal("fetch", upstream);
  vi.stubEnv("ELEVENLABS_API_KEY", KEY);
  vi.stubEnv("ELEVENLABS_VOICE_ID", "");
  vi.spyOn(console, "error").mockImplementation(logged);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const mp3 = (bytes = [1, 2, 3]) =>
  new Response(new Uint8Array(bytes), { headers: { "Content-Type": "audio/mpeg" } });

function post(body: unknown, { cookie = session, type = "application/json" } = {}) {
  return ttsRoute.POST(
    new Request("http://localhost/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": type,
        ...(cookie && { cookie: `${SESSION_COOKIE}=${cookie}` }),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

/** What the voice service was asked. */
function asked() {
  const [url, init] = upstream.mock.calls[0];
  return {
    url: String(url),
    headers: new Headers(init?.headers),
    body: JSON.parse(init?.body as string) as { text: string; model_id: string },
  };
}

describe("who may ask", () => {
  it.each([
    ["no cookie", ""],
    ["an unknown session", "twg_nobody"],
  ])("refuses %s", async (_who, cookie) => {
    const response = await post({ text: "Hello." }, { cookie });
    expect(response.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses an MCP token used as a session", async () => {
    expect((await post({ text: "Hello." }, { cookie: mcp })).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("what may be asked", () => {
  it.each<[string, unknown]>([
    ["no text", {}],
    ["empty text", { text: "" }],
    ["blank text", { text: "   \n " }],
    ["a number", { text: 5 }],
    ["nothing to say", { text: "🎉 D0606" }],
    ["broken JSON", "{"],
    ["a huge body", { text: "a".repeat(30_000) }],
  ])("refuses %s", async (_what, body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses a body that is not sent as JSON", async () => {
    expect((await post({ text: "Hello." }, { type: "text/plain" })).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("the sound", () => {
  it("is returned as MP3 and never cached", async () => {
    const response = await post({ text: "**Masala Dosa** (D0606) is ₹90." });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
    const { url, headers, body } = asked();
    expect(url).toBe(`https://api.elevenlabs.io/v1/text-to-speech/${DEFAULT_VOICE}`);
    expect(headers.get("xi-api-key")).toBe(KEY);
    expect(body).toEqual({ text: "Masala Dosa is rupees 90.", model_id: "eleven_flash_v2_5" });
  });

  it("is made from no more than 350 characters", async () => {
    await post({ text: "Paneer tikka is a good choice today. ".repeat(40) });
    expect(asked().body.text.length).toBeLessThanOrEqual(350);
    expect(asked().body.text.endsWith("today.")).toBe(true);
  });

  it.each([
    ["a voice id that is set", "21m00Tcm4TlvDq8ikWAM", "21m00Tcm4TlvDq8ikWAM"],
    ["the default over a key set as the voice", "sk_not_a_real_key_000", DEFAULT_VOICE],
    ["the default over a path", "../../v1/user", DEFAULT_VOICE],
  ])("uses %s", async (_name, set, used) => {
    vi.stubEnv("ELEVENLABS_VOICE_ID", set);
    await post({ text: "Hello." });
    expect(asked().url).toBe(`https://api.elevenlabs.io/v1/text-to-speech/${used}`);
  });
});

describe("how often", () => {
  it("reads 20 replies an hour for a user, then answers 429 and calls no one", async () => {
    // The middle of this hour, so the window can't turn over while the test runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Math.floor(Date.now() / HOUR) * HOUR + HOUR / 2);
    for (let i = 0; i < 20; i += 1) expect((await post({ text: "Hello." })).status).toBe(200);

    const refused = await post({ text: "Hello." });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("1800");
    expect(await refused.json()).toEqual({ fallback: true });
    expect(upstream).toHaveBeenCalledTimes(20);

    const other = await createUser(store.db as Db);
    const cookie = (await issueToken(store.db as Db, other.id, "session")).token;
    expect((await post({ text: "Hello." }, { cookie })).status).toBe(200);

    vi.setSystemTime(Date.now() + HOUR);
    expect((await post({ text: "Hello." })).status).toBe(200);
  });

  it("counts nothing that could cost nothing", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    for (let i = 0; i < 25; i += 1) expect((await post({ text: "Hello." })).status).toBe(503);
    expect(await (store.db as Db).select().from(rateLimits)).toEqual([]);
  });
});

describe("when the voice can't be had", () => {
  async function fallsBack() {
    const response = await post({ text: "Hello there." });
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ fallback: true });
  }

  it("says so without a key, and calls no one", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    await fallsBack();
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([401, 429, 500])("says so on a %s, logging only the status", async (status) => {
    upstream.mockImplementation(async () => Response.json({ detail: "no" }, { status }));
    await fallsBack();
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(new RegExp(`tts upstream ${status}$`)),
    );
  });

  it.each<[string, () => Promise<Response>]>([
    ["an answer that is not sound", async () => Response.json({ ok: true })],
    ["empty sound", async () => mp3([])],
    ["a network failure", async () => Promise.reject(new TypeError("fetch failed"))],
    ["a timeout", async () => Promise.reject(new DOMException("slow", "TimeoutError"))],
  ])("says so on %s", async (_what, answer) => {
    upstream.mockImplementation(answer);
    await fallsBack();
    for (const [line] of logged.mock.calls) {
      expect(line).not.toContain(KEY);
      expect(line).not.toContain("Hello");
    }
  });
});
