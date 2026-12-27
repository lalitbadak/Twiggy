// The REST layer over the commerce engine. It signs the caller in, reads the input and picks
// the status. Every rule lives in lib/commerce/.
import { failure, isJsonRequest, readJson } from "../auth/http";
import { bearerTokenFrom, userFromBearer, userFromSession } from "../auth/request";
import { addItem, clearCart, getCart, removeItem, setQuantity } from "../commerce/cart";
import {
  cancelOrder,
  confirmationStatus,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../commerce/orders";
import { getMenu, searchRestaurants } from "../commerce/search";
import type {
  AddItemInput,
  CommerceContext,
  ConfirmationInput,
  ListOrdersInput,
  MenuInput,
  PlaceInput,
  PreviewInput,
  SearchInput,
  SetQuantityInput,
} from "../commerce/types";
import type { Db } from "../db";
import { send } from "./respond";

/** A bearer MCP token (P27) if one is sent, otherwise the web session cookie. */
async function signedIn(
  db: Db,
  request: Request,
  now: Date,
  work: (ctx: CommerceContext) => Promise<Response>,
): Promise<Response> {
  const user = bearerTokenFrom(request)
    ? await userFromBearer(db, request, now)
    : await userFromSession(db, request, now);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in, or send a valid bearer token.");
  return work({ db, user: { id: user.id }, now });
}

/** POST and PATCH need a JSON object, which another site's form cannot send. */
async function withBody(
  request: Request,
  work: (body: Record<string, unknown>) => Promise<Response>,
): Promise<Response> {
  const body = isJsonRequest(request) ? await readJson(request) : undefined;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return failure(400, "INVALID_INPUT", "Send a JSON object as application/json.");
  }
  return work(body as Record<string, unknown>);
}

const NUMBERS = new Set([
  "min_spice",
  "max_spice",
  "max_price",
  "min_rating",
  "max_eta_minutes",
  "limit",
]);
const BOOLEANS = new Set(["include_closed"]);
const LISTS = new Set(["exclude_allergens"]);

/** A query string as engine input. Anything that can't be converted is left to be rejected. */
function queryInput(request: Request): Record<string, unknown> {
  const params = new URL(request.url).searchParams;
  return Object.fromEntries(
    [...new Set(params.keys())].flatMap((key): [string, unknown][] => {
      const values = params.getAll(key).filter((value) => value.trim() !== "");
      const [first] = values;
      if (first === undefined) return [];
      if (LISTS.has(key)) return [[key, values.flatMap((value) => value.split(","))]];
      if (NUMBERS.has(key)) {
        return [[key, Number.isFinite(Number(first)) ? Number(first) : first]];
      }
      if (BOOLEANS.has(key) && (first === "true" || first === "false")) {
        return [[key, first === "true"]];
      }
      return [[key, first]];
    }),
  );
}

// The engine validates every input, so the casts below only satisfy the compiler.

export function listRestaurants(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, async (ctx) =>
    send(await searchRestaurants(ctx, queryInput(request) as SearchInput)),
  );
}

export function restaurantMenu(db: Db, request: Request, restaurantId: string, now = new Date()) {
  return signedIn(db, request, now, async (ctx) => {
    const input = { ...queryInput(request), restaurant_id: restaurantId } as MenuInput;
    return send(await getMenu(ctx, input));
  });
}

export function showCart(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, async (ctx) => send(await getCart(ctx)));
}

export function deleteCart(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, async (ctx) => send(await clearCart(ctx)));
}

export function createCartItem(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, (ctx) =>
    // `replace_cart` is the web's restaurant switch: empty and add as one change.
    withBody(request, async (body) => {
      const options = { replaceCart: body.replace_cart === true };
      return send(await addItem(ctx, body as AddItemInput, options));
    }),
  );
}

export function updateCartItem(db: Db, request: Request, dishId: string, now = new Date()) {
  return signedIn(db, request, now, (ctx) =>
    withBody(request, async (body) => {
      const input = { ...body, dish_id: dishId } as SetQuantityInput; // the path wins
      return send(await setQuantity(ctx, input));
    }),
  );
}

export function deleteCartItem(db: Db, request: Request, dishId: string, now = new Date()) {
  return signedIn(db, request, now, async (ctx) =>
    send(await removeItem(ctx, { dish_id: dishId })),
  );
}

export function createPreview(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, (ctx) =>
    withBody(request, async (body) => send(await previewOrder(ctx, body as PreviewInput))),
  );
}

export function showConfirmation(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, async (ctx) =>
    send(await confirmationStatus(ctx, queryInput(request) as ConfirmationInput)),
  );
}

export function createOrder(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, (ctx) =>
    withBody(request, async (body) => send(await placeOrder(ctx, body as PlaceInput), 201)),
  );
}

export function orderHistory(db: Db, request: Request, now = new Date()) {
  return signedIn(db, request, now, async (ctx) =>
    send(await listOrders(ctx, queryInput(request) as ListOrdersInput)),
  );
}

export function showOrder(db: Db, request: Request, orderId: string, now = new Date()) {
  return signedIn(db, request, now, async (ctx) =>
    send(await trackOrder(ctx, { order_id: orderId })),
  );
}

export function cancelOneOrder(db: Db, request: Request, orderId: string, now = new Date()) {
  return signedIn(db, request, now, (ctx) =>
    withBody(request, async () => send(await cancelOrder(ctx, { order_id: orderId }))),
  );
}
