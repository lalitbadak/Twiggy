import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEvalToken } from "@/lib/auth/eval-token";
import { SESSION_COOKIE, userFromBearer, userFromSession } from "@/lib/auth/request";
import { normalizeAllergens } from "@/lib/commerce/allergens";
import type { Db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { createTestDb } from "./helpers/test-db";

const TIMEOUT = 120_000;
const NOW = new Date("2027-01-01T10:20:00Z");

let db: Db;
let close: () => Promise<void>;
let counter = 0;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

/** A new address per call, so tests don't share rate-limit buckets. */
const freshIp = () => `10.1.0.${(counter += 1)}`;

const profile = { diet: "veg", allergens: ["peanut"], city: "Mumbai", budget: 400 };

function request(body: unknown, headers: Record<string, string> = { "x-real-ip": freshIp() }) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://test/api/eval/token", { method: "POST", headers, body: payload });
}

const userOf = (token: string) =>
  userFromBearer(
    db,
    new Request("http://test", { headers: { authorization: `Bearer ${token}` } }),
  );

/** Creates a token and returns it with the user it belongs to. */
async function create(body: unknown) {
  const response = await createEvalToken(db, request(body));
  expect(response.status).toBe(200);
  const { token } = (await response.json()) as { token: string };
  const user = await userOf(token);
  if (!user) throw new Error("the token did not resolve to a user");
  return { token, user };
}

describe("POST /api/eval/token", () => {
  it("returns only a token, uncached", async () => {
    const response = await createEvalToken(db, request(profile));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as object;
    expect(Object.keys(body)).toEqual(["token"]);
  });

  it("creates a separate, ready-to-order user each time", async () => {
    const first = await create(profile);
    const second = await create(profile);

    expect(first.user.id).not.toBe(second.user.id);
    expect(first.user).toMatchObject({
      isEval: true,
      email: null,
      passwordHash: null,
      profileCompleted: true,
      diet: "veg",
      allergens: ["peanut"],
      city: "Mumbai",
      budget: 400,
      address: null,
      lat: null,
      lng: null,
    });
  });

  it("gives an MCP token, not a web session", async () => {
    const { token } = await create(profile);
    const asCookie = new Request("http://test", {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    });
    expect(await userFromSession(db, asCookie)).toBeNull();
  });

  it("treats missing allergens and budget as none", async () => {
    const { user } = await create({ diet: "jain", city: "Pune" });
    expect(user).toMatchObject({ allergens: [], budget: null });
    expect((await create({ ...profile, budget: null })).user.budget).toBeNull();
  });

  it("applies synonyms and keeps words it doesn't know", async () => {
    const { user } = await create({ ...profile, allergens: [" Nuts ", "milk", "Fish", "peanut"] });
    expect(user.allergens).toEqual(["peanut", "tree_nut", "dairy", "fish"]);
    const odd = await create({ ...profile, allergens: ["constructor", ""] });
    expect(odd.user.allergens).toEqual(["constructor"]);
  });

  it("accepts city aliases and any letter case", async () => {
    for (const [sent, stored] of [
      ["Bangalore", "Bengaluru"],
      ["BOMBAY", "Mumbai"],
      [" pune ", "Pune"],
    ]) {
      expect((await create({ ...profile, city: sent })).user.city).toBe(stored);
    }
  });

  it("accepts extra fields and needs no content type", async () => {
    const { user } = await create({ ...profile, isEval: false, email: "x@example.com" });
    expect(user).toMatchObject({ isEval: true, email: null });
  });

  it("rejects invalid bodies", async () => {
    const bad = [
      "",
      "{not json",
      {},
      { ...profile, diet: "vegan" },
      { ...profile, diet: undefined },
      { ...profile, city: "Paris" },
      { ...profile, city: undefined },
      { ...profile, allergens: "peanut" },
      { ...profile, allergens: null },
      { ...profile, allergens: [1] },
      { ...profile, budget: 0 },
      { ...profile, budget: 12.5 },
      { ...profile, budget: "400" },
    ];
    for (const body of bad) {
      expect((await createEvalToken(db, request(body))).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("normalizeAllergens", () => {
  it.each([
    ["peanuts", ["peanut"]],
    ["Ground Nuts", ["peanut"]],
    ["groundnuts", ["peanut"]],
    ["nut", ["peanut", "tree_nut"]],
    ["tree nut", ["tree_nut"]],
    ["tree nuts", ["tree_nut"]],
    ["Tree-Nuts", ["tree_nut"]],
    ["TREE_NUTS", ["tree_nut"]],
    ["tree_nut", ["tree_nut"]],
    ["almonds", ["tree_nut"]],
    ["cashews", ["tree_nut"]],
    ["cashew  nuts", ["tree_nut"]],
    ["walnuts", ["tree_nut"]],
    ["pistachios", ["tree_nut"]],
    ["prawns", ["shellfish"]],
    ["shrimps", ["shellfish"]],
    ["crabs", ["shellfish"]],
    ["lobsters", ["shellfish"]],
    ["shell fish", ["shellfish"]],
    ["soy beans", ["soy"]],
    ["fishes", ["fish"]],
    ["sea food", ["shellfish", "fish"]],
    ["celiac", ["gluten"]],
    ["Coeliac", ["gluten"]],
    ["celiacs", ["gluten"]],
    ["coeliac disease", ["gluten"]],
    ["Celiac-Disease", ["gluten"]],
  ])("reads %j", (word, expected) => {
    expect(normalizeAllergens([word])).toEqual(expected);
  });

  it.each([
    ["peanut allergy", ["peanut"]],
    ["gluten free", ["gluten"]],
    ["allergic to peanuts!", ["peanut"]],
    ["lactose intolerant", ["dairy"]],
    ["tree nut allergy", ["tree_nut"]],
    ["severe nut allergy", ["peanut", "tree_nut"]],
    ["shell fish allergy", ["shellfish"]],
    ["peanut and sesame", ["peanut"]],
    ["eggs, soy and wheat", ["egg", "soy", "gluten"]],
  ])("keeps %j and adds the allergens named in it", (phrase, found) => {
    expect(normalizeAllergens([phrase])).toEqual([phrase, ...found]);
  });

  it("finds allergens only as whole words", () => {
    const words = ["eggplant", "coconut", "nutmeg", "butternut squash"];
    expect(normalizeAllergens(words)).toEqual(words);
  });

  it("keeps unknown words as typed and merges repeats", () => {
    expect(normalizeAllergens(["pine-apple", "Peanut", "peanuts"])).toEqual([
      "pine-apple",
      "peanut",
    ]);
  });
});

describe("eval token rate limit", () => {
  const send = (headers: Record<string, string>, body: unknown = profile, now = NOW) =>
    createEvalToken(db, request(body, headers), now);

  it(
    "allows 60 an hour per address, not counting invalid requests",
    async () => {
      const headers = { "x-real-ip": freshIp() };
      for (let n = 0; n < 5; n += 1) expect((await send(headers, {})).status).toBe(400);
      for (let n = 0; n < 60; n += 1) expect((await send(headers)).status).toBe(200);

      const evalUsers = async () =>
        (await db.select().from(users).where(eq(users.isEval, true))).length;
      const before = await evalUsers();
      const blocked = await send(headers);
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("2400");
      expect(blocked.headers.get("cache-control")).toBe("no-store");
      expect(await evalUsers()).toBe(before);

      expect((await send({ "x-real-ip": freshIp() })).status).toBe(200);
      expect((await send(headers, profile, new Date("2027-01-01T11:00:00Z"))).status).toBe(200);
    },
    TIMEOUT,
  );

  it(
    "uses 127.0.0.1 when the platform gives no address, ignoring x-forwarded-for",
    async () => {
      for (let n = 0; n < 60; n += 1) {
        expect((await send({ "x-forwarded-for": `203.0.113.${n}` })).status).toBe(200);
      }
      expect((await send({})).status).toBe(429);
      expect((await send({ "x-real-ip": "127.0.0.1" })).status).toBe(429);
    },
    TIMEOUT,
  );

  // PGlite has one connection, so this shows the counting is right, not that Postgres
  // behaves the same under truly parallel connections.
  it(
    "lets exactly 60 of 70 simultaneous requests through",
    async () => {
      const headers = { "x-real-ip": freshIp() };
      const responses = await Promise.all(Array.from({ length: 70 }, () => send(headers)));
      const statuses = responses.map((response) => response.status);
      expect(statuses.filter((status) => status === 200)).toHaveLength(60);
      expect(statuses.filter((status) => status === 429)).toHaveLength(10);
    },
    TIMEOUT,
  );
});
