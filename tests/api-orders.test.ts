import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as cancelRoute from "@/app/api/orders/[id]/cancel/route";
import * as orderRoute from "@/app/api/orders/[id]/route";
import * as previewRoute from "@/app/api/orders/preview/route";
import * as ordersRoute from "@/app/api/orders/route";
import * as profileRoute from "@/app/api/profile/route";
import {
  cancelOneOrder,
  createCartItem,
  createOrder,
  createPreview,
  orderHistory,
  showOrder,
} from "@/lib/api/commerce";
import { SESSION_COOKIE } from "@/lib/auth/request";
import { issueToken } from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import {
  after,
  createCatalogDb,
  createUser,
  descriptionsIn,
  MINUTE,
  NOW,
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

/** D0001 is a veg dosa at R001 (Bengaluru): ₹343, no allergens. */
const DOSA = "D0001";

/** `now` sets when the session starts, for the tests that run on a fixed clock. */
async function signIn(profile?: Parameters<typeof createUser>[1], now = new Date()) {
  const user = await createUser(db, profile);
  const { token } = await issueToken(db, user.id, "session", now);
  return `${SESSION_COOKIE}=${token}`;
}

function req(method: string, path: string, cookie: string, body?: unknown) {
  const headers = new Headers({ cookie });
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });

const fill = (cookie: string, quantity = 1, now?: Date) =>
  createCartItem(db, req("POST", "/api/cart/items", cookie, { dish_id: DOSA, quantity }), now);

const preview = (cookie: string, body: unknown = {}) =>
  previewRoute.POST(req("POST", "/api/orders/preview", cookie, body));
const place = (cookie: string, body: unknown) =>
  ordersRoute.POST(req("POST", "/api/orders", cookie, body));
const list = (cookie: string, query = "") =>
  ordersRoute.GET(req("GET", `/api/orders${query}`, cookie));
const track = (cookie: string, id: string) =>
  orderRoute.GET(req("GET", `/api/orders/${id}`, cookie), context(id));
const cancel = (cookie: string, id: string) =>
  cancelRoute.POST(req("POST", `/api/orders/${id}/cancel`, cookie, {}), context(id));

async function confirmationFor(cookie: string, quantity = 1) {
  await fill(cookie, quantity);
  return (await (await preview(cookie)).json()).confirmation_id as string;
}

/** Places an order on the fixed clock. */
async function orderAt(cookie: string, now: Date) {
  await fill(cookie, 1, now);
  const previewed = await createPreview(
    db,
    req("POST", "/api/orders/preview", cookie, {}),
    now,
  );
  const { confirmation_id } = await previewed.json();
  const placed = await createOrder(
    db,
    req("POST", "/api/orders", cookie, { confirmation_id }),
    now,
  );
  expect(placed.status).toBe(201);
  return (await placed.json()).order_id as string;
}

async function expectRefusal(response: Response, status: number, code: string) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ code, error: expect.any(String) });
  expect(response.status).toBe(status);
}

describe("GET /api/orders/preview", () => {
  const status = (cookie: string, query: string) =>
    previewRoute.GET(req("GET", `/api/orders/preview${query}`, cookie));

  it("says whether a confirmation is still live, and changes nothing", async () => {
    const cookie = await signIn();
    const id = await confirmationFor(cookie);
    const query = `?confirmation_id=${id}`;

    const first = await status(cookie, query);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(await first.json()).toEqual({ confirmation_id: id, live: true });

    await preview(cookie, { budget: 100 });
    expect(await (await status(cookie, query)).json()).toMatchObject({ live: false });
    expect(await (await status(await signIn(), query)).json()).toMatchObject({ live: false });
  });

  it("needs a sign-in and a confirmation id", async () => {
    await expectRefusal(await status("", "?confirmation_id=x"), 401, "UNAUTHORIZED");
    await expectRefusal(await status(await signIn(), ""), 400, "INVALID_INPUT");
  });
});

describe("preview and place", () => {
  it("previews, places once with 201, and reports the order on a replay", async () => {
    const cookie = await signIn();
    await fill(cookie);
    const previewed = await preview(cookie);
    expect(previewed.status).toBe(200);
    const { confirmation_id, total } = await previewed.json();
    expect(total).toBe(343);

    const placed = await place(cookie, { confirmation_id });
    expect(placed.status).toBe(201);
    expect(placed.headers.get("cache-control")).toBe("no-store");
    const order = await placed.json();
    expect(order).toMatchObject({ status: "PLACED", total: 343, can_cancel: true });
    expect(descriptionsIn(order)).toEqual([]);

    const replay = await place(cookie, { confirmation_id });
    expect(replay.status).toBe(409);
    expect(await replay.json()).toMatchObject({
      code: "CONFIRMATION_USED",
      details: { order_id: order.order_id },
    });
  });

  it("maps an empty cart to 409 and an exceeded budget to 422", async () => {
    const cookie = await signIn();
    await expectRefusal(await preview(cookie), 409, "EMPTY_CART");
    await fill(cookie);
    await expectRefusal(await preview(cookie, { budget: 100 }), 422, "OVER_BUDGET");
  });

  it("needs a second confirmation above ₹2,000", async () => {
    const cookie = await signIn();
    const confirmation_id = await confirmationFor(cookie, 6);
    await expectRefusal(await place(cookie, { confirmation_id }), 422, "LARGE_ORDER_NOT_CONFIRMED");
    const confirmed = await place(cookie, { confirmation_id, confirm_large_order: true });
    expect(confirmed.status).toBe(201);
  });

  it("answers 409 once the confirmation has expired", async () => {
    const cookie = await signIn(undefined, NOW);
    await fill(cookie, 1, NOW);
    const previewed = await createPreview(
      db,
      req("POST", "/api/orders/preview", cookie, {}),
      NOW,
    );
    const { confirmation_id } = await previewed.json();
    const late = await createOrder(
      db,
      req("POST", "/api/orders", cookie, { confirmation_id }),
      after(11 * MINUTE),
    );
    await expectRefusal(late, 409, "CONFIRMATION_EXPIRED");
  });

  it("voids a preview when the profile's diet, allergens, city or address changes", async () => {
    const profile = { diet: "nonveg", allergens: [], budget: 500, city: "Bengaluru", address: "1 Road" };
    const save = (cookie: string, change: object) =>
      profileRoute.PUT(req("PUT", "/api/profile", cookie, { ...profile, ...change }));

    const cookie = await signIn({ address: "1 Road" });
    const confirmation_id = await confirmationFor(cookie);
    // The cart has no egg, so only the voiding stops this order.
    expect((await save(cookie, { allergens: ["egg"] })).status).toBe(200);
    await expectRefusal(await place(cookie, { confirmation_id }), 409, "CONFIRMATION_EXPIRED");

    // A new budget is not a safety change.
    const other = await signIn({ address: "1 Road" });
    const kept = await confirmationFor(other);
    expect((await save(other, { budget: 900 })).status).toBe(200);
    expect((await place(other, { confirmation_id: kept })).status).toBe(201);
  });

  it("needs a confirmation id of the caller's own", async () => {
    const owner = await signIn();
    const other = await signIn();
    const confirmation_id = await confirmationFor(owner);
    await expectRefusal(await place(other, { confirmation_id }), 404, "NOT_FOUND");
    await expectRefusal(await place(owner, {}), 400, "INVALID_INPUT");
    expect((await (await list(owner)).json()).orders).toEqual([]);
  });
});

describe("history, tracking and cancelling", () => {
  it("lists the newest first, up to the limit, and only the caller's own", async () => {
    const cookie = await signIn(undefined, NOW);
    const first = await orderAt(cookie, NOW);
    const second = await orderAt(cookie, after(MINUTE));
    const ids = async (response: Response) =>
      (await response.json()).orders.map((order: { order_id: string }) => order.order_id);

    const stranger = await list(await signIn());
    expect(stranger.status).toBe(200);
    expect(await ids(stranger)).toEqual([]);

    const history = (query: string) =>
      orderHistory(db, req("GET", `/api/orders${query}`, cookie), after(2 * MINUTE));
    const all = await history("");
    expect(all.status).toBe(200);
    expect(await ids(all)).toEqual([second, first]);
    expect(await ids(await history("?limit=1"))).toEqual([second]);
    await expectRefusal(await history("?limit=0"), 400, "INVALID_INPUT");
    await expectRefusal(await history("?limit=51"), 400, "INVALID_INPUT");
  });

  it("shows each listed order with its own items and restaurant", async () => {
    const cookie = await signIn();
    const confirmation_id = await confirmationFor(cookie, 2);
    await place(cookie, { confirmation_id });
    const { orders } = await (await list(cookie)).json();
    expect(orders).toMatchObject([
      {
        restaurant: { restaurant_id: "R001", name: expect.any(String) },
        items: [{ dish_id: DOSA, quantity: 2, line_total: 686 }],
        total: 686,
      },
    ]);
  });

  it("tracks and cancels, then refuses a second cancel", async () => {
    const cookie = await signIn();
    const confirmation_id = await confirmationFor(cookie);
    const { order_id } = await (await place(cookie, { confirmation_id })).json();

    const tracked = await track(cookie, order_id);
    expect(tracked.status).toBe(200);
    expect(await tracked.json()).toMatchObject({ order_id, status: "PLACED" });

    const cancelled = await cancel(cookie, order_id);
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ status: "CANCELLED", can_cancel: false });
    await expectRefusal(await cancel(cookie, order_id), 409, "ALREADY_CANCELLED");
  });

  it("answers 409 once the order has left", async () => {
    const cookie = await signIn(undefined, NOW);
    const id = await orderAt(cookie, NOW);
    const later = after(24 * 60 * MINUTE);
    const tracked = await showOrder(db, req("GET", `/api/orders/${id}`, cookie), id, later);
    expect(await tracked.json()).toMatchObject({ status: "DELIVERED" });
    const tooLate = await cancelOneOrder(
      db,
      req("POST", `/api/orders/${id}/cancel`, cookie, {}),
      id,
      later,
    );
    await expectRefusal(tooLate, 409, "TOO_LATE_TO_CANCEL");
  });

  it("needs JSON to cancel", async () => {
    const cookie = await signIn();
    const response = await cancelRoute.POST(
      req("POST", "/api/orders/x/cancel", cookie),
      context("x"),
    );
    await expectRefusal(response, 400, "INVALID_INPUT");
  });

  it("hides another user's order", async () => {
    const owner = await signIn();
    const other = await signIn();
    const confirmation_id = await confirmationFor(owner);
    const { order_id } = await (await place(owner, { confirmation_id })).json();

    await expectRefusal(await track(other, order_id), 404, "NOT_FOUND");
    await expectRefusal(await cancel(other, order_id), 404, "NOT_FOUND");
    await expectRefusal(await track(owner, "not-an-id"), 404, "NOT_FOUND");
    expect((await (await track(owner, order_id)).json()).status).toBe("PLACED");
  });
});
