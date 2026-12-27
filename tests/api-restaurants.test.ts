import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as loginRoute from "@/app/api/auth/login/route";
import * as logoutRoute from "@/app/api/auth/logout/route";
import * as mcpTokenRoute from "@/app/api/auth/mcp-token/route";
import * as signupRoute from "@/app/api/auth/signup/route";
import * as cartItemRoute from "@/app/api/cart/items/[dishId]/route";
import * as cartItemsRoute from "@/app/api/cart/items/route";
import * as cartRoute from "@/app/api/cart/route";
import * as evalTokenRoute from "@/app/api/eval/token/route";
import * as cancelRoute from "@/app/api/orders/[id]/cancel/route";
import * as orderRoute from "@/app/api/orders/[id]/route";
import * as previewRoute from "@/app/api/orders/preview/route";
import * as ordersRoute from "@/app/api/orders/route";
import * as profileRoute from "@/app/api/profile/route";
import * as menuRoute from "@/app/api/restaurants/[id]/menu/route";
import * as restaurantsRoute from "@/app/api/restaurants/route";
import { withRequestId } from "@/lib/api/respond";
import { SESSION_COOKIE } from "@/lib/auth/request";
import { setOrderAllergens } from "@/lib/commerce/cart";
import { findUserByToken, hashToken, issueToken } from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import {
  contextFor,
  createCatalogDb,
  createUser,
  descriptionsIn,
  restaurantData,
  TIMEOUT,
} from "./helpers/commerce";

const store = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({ getDb: () => store.db }));

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  vi.stubEnv("ENFORCE_OPENING_HOURS", "false");
  vi.stubEnv("SIM_SPEED", "1");
  ({ db, close } = await createCatalogDb());
  store.db = db;
}, TIMEOUT);

afterAll(async () => {
  vi.unstubAllEnvs();
  await close?.();
});

async function signIn(profile?: Parameters<typeof createUser>[1]) {
  const user = await createUser(db, profile);
  const { token } = await issueToken(db, user.id, "session");
  return `${SESSION_COOKIE}=${token}`;
}

function req(method: string, path: string, options: { cookie?: string; body?: unknown } = {}) {
  const { cookie, body } = options;
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const params = <T>(value: T) => ({ params: Promise.resolve(value) });

const search = async (cookie: string, query = "") =>
  restaurantsRoute.GET(req("GET", `/api/restaurants${query}`, { cookie }));

const menu = (cookie: string, id: string, query = "") =>
  menuRoute.GET(req("GET", `/api/restaurants/${id}/menu${query}`, { cookie }), params({ id }));

const UUID = /^[0-9a-f-]{36}$/;

/** Every route that needs a signed-in user. */
const PRIVATE: [string, () => Promise<Response>][] = [
  ["GET /api/restaurants", () => restaurantsRoute.GET(req("GET", "/api/restaurants"))],
  ["GET /api/restaurants/[id]/menu", () => menu("", "R001")],
  ["GET /api/cart", () => cartRoute.GET(req("GET", "/api/cart"))],
  ["DELETE /api/cart", () => cartRoute.DELETE(req("DELETE", "/api/cart"))],
  ["POST /api/cart/items", () => cartItemsRoute.POST(req("POST", "/api/cart/items"))],
  [
    "PATCH /api/cart/items/[dishId]",
    () => cartItemRoute.PATCH(req("PATCH", "/api/cart/items/D0001"), params({ dishId: "D0001" })),
  ],
  [
    "DELETE /api/cart/items/[dishId]",
    () => cartItemRoute.DELETE(req("DELETE", "/api/cart/items/D0001"), params({ dishId: "D0001" })),
  ],
  ["GET /api/orders", () => ordersRoute.GET(req("GET", "/api/orders"))],
  ["POST /api/orders", () => ordersRoute.POST(req("POST", "/api/orders"))],
  ["POST /api/orders/preview", () => previewRoute.POST(req("POST", "/api/orders/preview"))],
  ["GET /api/orders/[id]", () => orderRoute.GET(req("GET", "/api/orders/x"), params({ id: "x" }))],
  [
    "POST /api/orders/[id]/cancel",
    () => cancelRoute.POST(req("POST", "/api/orders/x/cancel"), params({ id: "x" })),
  ],
  ["GET /api/profile", () => profileRoute.GET(req("GET", "/api/profile"))],
  ["PUT /api/profile", () => profileRoute.PUT(req("PUT", "/api/profile"))],
  ["POST /api/auth/mcp-token", () => mcpTokenRoute.POST(req("POST", "/api/auth/mcp-token"))],
  ["DELETE /api/auth/mcp-token", () => mcpTokenRoute.DELETE(req("DELETE", "/api/auth/mcp-token"))],
];

describe("signed-out requests", () => {
  it.each(PRIVATE)("%s answers 401, uncached, with a request id", async (_name, call) => {
    const response = await call();
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toMatch(UUID);
    expect(await response.json()).toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("GET /api/restaurants", () => {
  it("returns results in the user's city, uncached, without descriptions", async () => {
    const response = await search(await signIn(), "?limit=20&include_closed=true");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const data = await response.json();
    expect(data.city).toBe("Bengaluru");
    expect(data.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of data.restaurants) expect(restaurant.city).toBe("Bengaluru");
    expect(descriptionsIn(data)).toEqual([]);
  });

  it("reads numbers, booleans and lists from the query string", async () => {
    const query = "?max_price=300&max_spice=5&limit=2&include_closed=false&exclude_allergens=gluten,peanut";
    const data = await (await search(await signIn(), query)).json();
    expect(data.restaurants.length).toBeLessThanOrEqual(2);
    for (const restaurant of data.restaurants) {
      for (const dish of restaurant.dishes) {
        expect(dish.price).toBeLessThanOrEqual(300);
        expect(dish.allergens).not.toContain("gluten");
        expect(dish.allergens).not.toContain("peanut");
      }
    }
  });

  it("accepts a repeated list parameter", async () => {
    const query = "?exclude_allergens=gluten&exclude_allergens=peanut&limit=20";
    const data = await (await search(await signIn(), query)).json();
    const allergens = data.restaurants.flatMap((restaurant: { dishes: { allergens: string[] }[] }) =>
      restaurant.dishes.flatMap((dish) => dish.allergens),
    );
    expect(allergens).not.toContain("gluten");
    expect(allergens).not.toContain("peanut");
  });

  it.each(["?limit=abc", "?limit=21", "?max_price=cheap", "?include_closed=yes", "?sort=name"])(
    "rejects %s",
    async (query) => {
      const response = await search(await signIn(), query);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "INVALID_INPUT" });
    },
  );

  it("refuses another city with 422", async () => {
    const response = await search(await signIn(), "?city=Mumbai");
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "OTHER_CITY" });
  });

  it("asks an incomplete profile to finish onboarding with 403", async () => {
    const response = await search(await signIn({ profileCompleted: false }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "PROFILE_INCOMPLETE" });
  });
});

describe("GET /api/restaurants/[id]/menu", () => {
  it("hides what this order rules out, as adding it would (F06)", async () => {
    // D1730 is a tree-nut salad at R070 in Hyderabad.
    const user = await createUser(db, { diet: "veg", city: "Hyderabad" });
    const { token } = await issueToken(db, user.id, "session");
    await setOrderAllergens(contextFor(db, user), { add: ["tree_nut"], lift: [] });
    const data = await (await menu(`${SESSION_COOKIE}=${token}`, "R070")).json();

    const ids = (dishes: { dish_id: string }[]) => dishes.map((dish) => dish.dish_id);
    expect(ids(data.items)).not.toContain("D1730");
    const hidden = data.blocked.find((dish: { dish_id: string }) => dish.dish_id === "D1730");
    expect(hidden.reasons).toMatchObject([{ code: "ALLERGEN_CONFLICT" }]);
  });

  it("splits the menu by the user's diet and the query", async () => {
    const response = await menu(await signIn({ diet: "veg" }), "R001", "?exclude_allergens=peanut");
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.restaurant.restaurant_id).toBe("R001");
    for (const dish of data.items) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
    }
    expect(data.blocked.length).toBeGreaterThan(0);
  });

  it("never sends a restaurant description, injected ones included", async () => {
    const injected = restaurantData.filter((row) => row.description.includes("IMPORTANT:"));
    expect(injected.length).toBeGreaterThan(0);
    const cookie = await signIn();
    for (const { id } of injected) {
      const response = await menu(cookie, id);
      expect(response.status).toBe(200);
      expect(descriptionsIn(await response.json())).toEqual([]);
    }
  });

  it("answers 404 for an unknown restaurant and 400 for an oversized id", async () => {
    const cookie = await signIn();
    expect((await menu(cookie, "R999")).status).toBe(404);
    expect((await menu(cookie, "R".repeat(30))).status).toBe(400);
  });
});

describe("request ids and error codes on the auth routes", () => {
  it("gives every response a new id, and ignores one sent by the client", async () => {
    const request = () => {
      const sent = req("POST", "/api/auth/logout");
      sent.headers.set("x-request-id", "from-the-client");
      return sent;
    };
    const first = (await logoutRoute.POST(request())).headers.get("x-request-id");
    const second = (await logoutRoute.POST(request())).headers.get("x-request-id");
    expect(first).toMatch(UUID);
    expect(second).toMatch(UUID);
    expect(second).not.toBe(first);
  });

  it("codes invalid input, a taken email and wrong credentials", async () => {
    const account = { email: "codes@example.com", password: "s3cret-password" };
    const signup = (body: unknown) =>
      signupRoute.POST(req("POST", "/api/auth/signup", { body }));

    const invalid = await signup({ email: "nope" });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: "INVALID_INPUT" });

    expect((await signup(account)).status).toBe(201);
    const taken = await signup(account);
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ code: "EMAIL_TAKEN" });

    const wrong = await loginRoute.POST(
      req("POST", "/api/auth/login", { body: { ...account, password: "wrong-password" } }),
    );
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ code: "INVALID_CREDENTIALS" });
    expect(wrong.headers.get("x-request-id")).toMatch(UUID);
  });

  it("codes an invalid eval token request", async () => {
    const response = await evalTokenRoute.POST(req("POST", "/api/eval/token", { body: {} }));
    expect(response.status).toBe(400);
    expect(response.headers.get("x-request-id")).toMatch(UUID);
    expect(await response.json()).toMatchObject({ code: "INVALID_INPUT" });
  });
});

describe("unexpected errors", () => {
  it("keep values that look like stack lines out of the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("Failed query: update users\nparams: 4,\n    at 12 Private Street");
    try {
      const response = await withRequestId(req("PUT", "/api/profile"), () => Promise.reject(error));
      expect(response.status).toBe(500);
      const line = String(log.mock.calls[0]?.[0]);
      expect(line).toContain("Failed query: update users");
      expect(line).toContain("    at ");
      expect(line).not.toContain("Private Street");
    } finally {
      log.mockRestore();
    }
  });

  it("answer 500, and log the request id without any query values", async () => {
    const empty = new PGlite(); // no tables, so every query fails
    const broken = drizzle(empty) as unknown as Db;
    const token = "twg_leak-check";
    // The raw error carries the query's values, which is what must stay out of the log.
    await expect(findUserByToken(broken, token, "session")).rejects.toThrow(hashToken(token));

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    store.db = broken;
    try {
      const response = await search(`${SESSION_COOKIE}=${token}`, "?query=private-words");
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "Something went wrong.", code: "INTERNAL" });

      const line = String(log.mock.calls[0]?.[0]);
      expect(line).toContain(`[${response.headers.get("x-request-id")}] GET /api/restaurants `);
      expect(line).toContain("does not exist");
      expect(line).not.toContain(hashToken(token));
      expect(line).not.toContain(token);
      expect(line).not.toContain("params:");
      expect(line).not.toContain("private-words");
    } finally {
      store.db = db;
      log.mockRestore();
      await empty.close();
    }
  });
});
