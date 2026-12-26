import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as mcpTokenRoute from "@/app/api/auth/mcp-token/route";
import * as cartItemRoute from "@/app/api/cart/items/[dishId]/route";
import * as cartItemsRoute from "@/app/api/cart/items/route";
import * as cartRoute from "@/app/api/cart/route";
import * as profileRoute from "@/app/api/profile/route";
import { SESSION_COOKIE } from "@/lib/auth/request";
import { issueToken } from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import { createCatalogDb, createUser, findDish, restaurantOf, TIMEOUT } from "./helpers/commerce";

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

/** D0001 is a veg dosa at R001 (Bengaluru): ₹343, no allergens. */
const DOSA = "D0001";
/** A nonveg dish and a gluten dish from the same restaurant. */
const CHICKEN = "D0002";
const UPMA = "D0003";

const elsewhere = findDish(
  (dish, restaurant) =>
    dish.restaurant_id !== "R001" && restaurant.city === "Bengaluru" && restaurant.is_open,
);
const closed = findDish(
  (dish) => restaurantOf(dish).city === "Bengaluru" && !restaurantOf(dish).is_open,
);

interface Auth {
  cookie?: string;
  bearer?: string;
}

async function signIn(profile?: Parameters<typeof createUser>[1]) {
  const user = await createUser(db, profile);
  const session = (await issueToken(db, user.id, "session")).token;
  const mcp = (await issueToken(db, user.id, "mcp")).token;
  return { id: user.id, session, mcp, cookie: `${SESSION_COOKIE}=${session}` };
}

function req(
  method: string,
  path: string,
  { cookie, bearer, body, contentType }: Auth & { body?: unknown; contentType?: string } = {},
) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (bearer) headers.set("authorization", `Bearer ${bearer}`);
  if (body !== undefined) headers.set("content-type", contentType ?? "application/json");
  return new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const context = (dishId: string) => ({ params: Promise.resolve({ dishId }) });

const view = (auth: Auth) => cartRoute.GET(req("GET", "/api/cart", auth));
const add = (auth: Auth, body: unknown, contentType?: string) =>
  cartItemsRoute.POST(req("POST", "/api/cart/items", { ...auth, body, contentType }));
const change = (auth: Auth, dishId: string, body: unknown) =>
  cartItemRoute.PATCH(req("PATCH", `/api/cart/items/${dishId}`, { ...auth, body }), context(dishId));
const remove = (auth: Auth, dishId: string) =>
  cartItemRoute.DELETE(req("DELETE", `/api/cart/items/${dishId}`, auth), context(dishId));
const clear = (auth: Auth) => cartRoute.DELETE(req("DELETE", "/api/cart", auth));

const quantities = async (auth: Auth) => {
  const data = await (await view(auth)).json();
  return data.items.map((item: { dish_id: string; quantity: number }) => [
    item.dish_id,
    item.quantity,
  ]);
};

async function expectRefusal(response: Response, status: number, code: string) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ code, error: expect.any(String) });
  expect(response.status).toBe(status);
}

describe("cart routes", () => {
  it("adds, changes, removes and clears", async () => {
    const user = await signIn();
    const added = await add(user, { dish_id: DOSA, quantity: 2 });
    expect(added.status).toBe(200);
    expect(added.headers.get("cache-control")).toBe("no-store");
    expect(await added.json()).toMatchObject({ total: 686, items: [{ dish_id: DOSA }] });

    expect((await change(user, DOSA, { quantity: 3 })).status).toBe(200);
    expect(await quantities(user)).toEqual([[DOSA, 3]]);

    expect((await remove(user, DOSA)).status).toBe(200);
    expect(await quantities(user)).toEqual([]);

    await add(user, { dish_id: DOSA });
    const cleared = await clear(user);
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({ restaurant: null, items: [], total: 0 });
  });

  it("changes the dish in the path, whatever the body says", async () => {
    const user = await signIn();
    await add(user, { dish_id: DOSA });
    await add(user, { dish_id: CHICKEN });
    await change(user, DOSA, { dish_id: CHICKEN, quantity: 4 });
    expect(await quantities(user)).toEqual([
      [DOSA, 4],
      [CHICKEN, 1],
    ]);
  });

  it("answers 422 when a rule says no", async () => {
    const veg = await signIn({ diet: "veg" });
    await expectRefusal(await add(veg, { dish_id: CHICKEN }), 422, "DIET_CONFLICT");

    const gluten = await signIn({ allergens: ["gluten"] });
    await expectRefusal(await add(gluten, { dish_id: UPMA }), 422, "ALLERGEN_CONFLICT");

    const user = await signIn();
    await expectRefusal(await add(user, { dish_id: closed.id }), 422, "RESTAURANT_CLOSED");
    await add(user, { dish_id: DOSA, quantity: 50 });
    await expectRefusal(await add(user, { dish_id: DOSA }), 422, "QUANTITY_LIMIT");
  });

  it("asks before adding when an allergy can't be checked", async () => {
    const user = await signIn({ allergens: ["kiwi"] });
    await expectRefusal(await add(user, { dish_id: DOSA }), 422, "UNCHECKED_ALLERGENS");
    const accepted = await add(user, { dish_id: DOSA, accept_unchecked_allergens: true });
    expect(accepted.status).toBe(200);
  });

  it("answers 409 for a second restaurant and 404 for missing dishes", async () => {
    const user = await signIn();
    await add(user, { dish_id: DOSA });
    await expectRefusal(await add(user, { dish_id: elsewhere.id }), 409, "DIFFERENT_RESTAURANT");
    await expectRefusal(await add(user, { dish_id: "D9999" }), 404, "NOT_FOUND");
    await expectRefusal(await change(user, CHICKEN, { quantity: 1 }), 404, "NOT_IN_CART");
    await expectRefusal(await remove(user, CHICKEN), 404, "NOT_IN_CART");
  });

  it("accepts only a JSON object sent as application/json", async () => {
    const user = await signIn();
    const form = await add(user, { dish_id: DOSA }, "text/plain");
    await expectRefusal(form, 400, "INVALID_INPUT");
    await expectRefusal(await add(user, [DOSA]), 400, "INVALID_INPUT");
    await expectRefusal(await add(user, { dish_id: DOSA, quantity: "2" }), 400, "INVALID_INPUT");
    expect(await quantities(user)).toEqual([]);
  });

  it("keeps each user's cart apart, and takes the user only from the sign-in", async () => {
    const a = await signIn();
    const b = await signIn();
    await add(b, { dish_id: DOSA, user_id: a.id });
    expect(await quantities(a)).toEqual([]);
    expect(await quantities(b)).toEqual([[DOSA, 1]]);
    await expectRefusal(await change(a, DOSA, { quantity: 5 }), 404, "NOT_IN_CART");
    expect(await quantities(b)).toEqual([[DOSA, 1]]);
  });
});

describe("bearer tokens (P27)", () => {
  it("lets an MCP token use the cart, as the same user", async () => {
    const user = await signIn();
    expect((await add({ bearer: user.mcp }, { dish_id: DOSA })).status).toBe(200);
    expect(await quantities({ cookie: user.cookie })).toEqual([[DOSA, 1]]);
  });

  it("keeps each token kind in its own place", async () => {
    const user = await signIn();
    await expectRefusal(await view({ bearer: user.session }), 401, "UNAUTHORIZED");
    await expectRefusal(
      await view({ cookie: `${SESSION_COOKIE}=${user.mcp}` }),
      401,
      "UNAUTHORIZED",
    );
    // A bad bearer token is never rescued by a good cookie.
    await expectRefusal(
      await view({ bearer: "twg_wrong", cookie: user.cookie }),
      401,
      "UNAUTHORIZED",
    );
  });

  it("does not open the profile or token routes", async () => {
    const { mcp } = await signIn();
    const auth = { bearer: mcp };
    await expectRefusal(
      await profileRoute.GET(req("GET", "/api/profile", auth)),
      401,
      "UNAUTHORIZED",
    );
    await expectRefusal(
      await mcpTokenRoute.POST(req("POST", "/api/auth/mcp-token", auth)),
      401,
      "UNAUTHORIZED",
    );
    await expectRefusal(
      await mcpTokenRoute.DELETE(req("DELETE", "/api/auth/mcp-token", auth)),
      401,
      "UNAUTHORIZED",
    );
  });
});
