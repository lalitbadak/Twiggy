import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db";
import {
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  type OrderSnapshot,
} from "../db/schema";
import { emptyCart, endOrderAllergens, loadCart, lockCart } from "./cart";
import {
  deliveryPoint,
  resolveSettings,
  timeline,
  travelMinutes,
  type Settings,
} from "./delivery";
import { statedBudget } from "./offers";
import {
  buildRules,
  dishBlocks,
  findRestaurant,
  loadProfile,
  refuseBlocks,
  refuseUnchecked,
  restaurantBlocks,
  restaurantColumns,
  type Dish,
  type Restaurant,
  type Rules,
} from "./safety";
import {
  atomically,
  cancelInput,
  confirmationInput,
  listOrdersInput,
  ok,
  parseInput,
  placeInput,
  previewInput,
  refuse,
  trackInput,
  type CancelInput,
  type CommerceContext,
  type ConfirmationInput,
  type ListOrdersInput,
  type PlaceInput,
  type PreviewInput,
  type Refusal,
  type Result,
  type TrackInput,
} from "./types";

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
export const LARGE_ORDER_RUPEES = 2000;

/** What a confirmation remembers. The request's safety choices are re-checked at order time. */
type Snapshot = OrderSnapshot & { excludeAllergens: string[]; acceptedUnchecked: string[] };

type Item = OrderSnapshot["items"][number];
type Order = typeof orders.$inferSelect;
type CartLines = { dish: Dish; quantity: number }[];

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

/** Status is never stored. It is read from the stage times. */
export function statusAt(order: Order, now: Date): OrderStatus {
  if (order.cancelledAt) return "CANCELLED";
  if (now >= order.deliveredAt) return "DELIVERED";
  if (now >= order.outForDeliveryAt) return "OUT_FOR_DELIVERY";
  if (now >= order.preparingAt) return "PREPARING";
  if (now >= order.acceptedAt) return "ACCEPTED";
  return "PLACED";
}

const isRecordId = (value: string) => z.uuid().safeParse(value).success;

const priced = (lines: CartLines): Item[] =>
  lines.map(({ dish, quantity }) => ({
    dishId: dish.id,
    name: dish.name,
    unitPrice: dish.price,
    quantity,
  }));

const totalOf = (items: Item[]) =>
  items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);

const longestPrep = (lines: CartLines) => Math.max(...lines.map((line) => line.dish.prepMinutes));

const itemViews = (items: Item[]) =>
  items.map((item) => ({
    dish_id: item.dishId,
    name: item.name,
    unit_price: item.unitPrice,
    quantity: item.quantity,
    line_total: item.unitPrice * item.quantity,
  }));

/** The closed, city, diet and allergen checks on a whole cart (P17). */
function checkOrder(
  rules: Rules,
  restaurant: Restaurant,
  lines: CartLines,
  now: Date,
  settings: Settings,
): Refusal | null {
  const closed = restaurantBlocks(rules, restaurant, now, settings);
  if (closed.length > 0) return refuseBlocks(closed, { restaurant_id: restaurant.id });
  const bad = lines.flatMap(({ dish }) =>
    dishBlocks(rules, dish).map((block) => ({ ...block, dish_id: dish.id, name: dish.name })),
  );
  if (bad.length === 0) return null;
  return refuse(bad[0].code, bad.map((b) => `${b.name}: ${b.reason}`).join(" "), { dishes: bad });
}

const overStatedBudget = (total: number, budget: number) =>
  refuse(
    "OVER_BUDGET",
    `The total is ₹${total}, over the ₹${budget} budget you gave Genie. ` +
      'Tell Genie a higher one or "no budget", or take something out.',
    { total, budget },
  );

export interface PreviewData {
  confirmation_id: string;
  expires_at: string;
  /** The cart this describes. Any later change to the cart voids the confirmation. */
  cart_version: number;
  restaurant: { restaurant_id: string; name: string };
  items: ReturnType<typeof itemViews>;
  total: number;
  eta_minutes: number;
  delivery_address: string | null;
  requires_large_order_confirmation: boolean;
  warnings: string[];
  unchecked_allergens: string[];
}

/**
 * Ends every confirmation the user hasn't used. Call it inside a transaction: the cart lock
 * keeps it from crossing a place_order in flight. A date long past reads as expired whatever a
 * server's clock says.
 */
export async function voidPreviews(tx: Db, userId: string) {
  await lockCart(tx, userId);
  await tx
    .update(orderConfirmations)
    .set({ expiresAt: new Date(0) })
    .where(and(eq(orderConfirmations.userId, userId), isNull(orderConfirmations.usedAt)));
}

/**
 * Checks the cart and issues the only thing place_order accepts: a confirmation id. Every
 * attempt, refused or not, voids the earlier ones, so only the newest can be placed (P6).
 */
export async function previewOrder(
  ctx: CommerceContext,
  input: PreviewInput = {},
): Promise<Result<PreviewData>> {
  return ctx.db.transaction(async (tx) => {
    await voidPreviews(tx, ctx.user.id);
    // A refusal rolls back only the attempt inside, so the voiding stands.
    return atomically<PreviewData>(tx, (attempt) => issuePreview({ ...ctx, db: attempt }, input));
  });
}

export interface ConfirmationStatus {
  confirmation_id: string;
  /** Unused, unexpired and not voided by a later preview attempt. */
  live: boolean;
}

/**
 * Whether the user's confirmation could still be used, so the web app can take a dead Confirm
 * button away. It only reads, and once an id is dead it stays dead. place_order checks it all
 * again.
 */
export async function confirmationStatus(
  ctx: CommerceContext,
  input: ConfirmationInput,
): Promise<Result<ConfirmationStatus>> {
  const parsed = parseInput(confirmationInput, input);
  if (!parsed.ok) return parsed;
  const { confirmation_id } = parsed.data;
  if (!isRecordId(confirmation_id)) return ok({ confirmation_id, live: false });
  const [row] = await ctx.db
    .select({ id: orderConfirmations.id })
    .from(orderConfirmations)
    .where(
      and(
        eq(orderConfirmations.id, confirmation_id),
        eq(orderConfirmations.userId, ctx.user.id),
        isNull(orderConfirmations.usedAt),
        gt(orderConfirmations.expiresAt, ctx.now ?? new Date()),
      ),
    );
  return ok({ confirmation_id, live: row !== undefined });
}

async function issuePreview(
  ctx: CommerceContext,
  input: PreviewInput,
): Promise<Result<PreviewData>> {
  const parsed = parseInput(previewInput, input);
  if (!parsed.ok) return parsed;
  const { budget, exclude_allergens = [], accept_unchecked_allergens } = parsed.data;
  const userId = ctx.user.id;
  const now = ctx.now ?? new Date();
  const settings = resolveSettings(ctx.settings);
  const tx = ctx.db;

  const loaded = await loadProfile(tx, userId);
  if (!loaded.ok) return loaded;
  const profile = loaded.data;
  const cart = await lockCart(tx, userId);
  const { restaurant, lines, orderAllergens } = await loadCart(tx, userId);
  if (!restaurant || lines.length === 0) return refuse("EMPTY_CART", "Your cart is empty.");

  const rules = buildRules(profile, {
    exclude_allergens: [...orderAllergens, ...exclude_allergens],
  });
  const refusal = checkOrder(rules, restaurant, lines, now, settings);
  if (refusal) return refusal;
  if (rules.unchecked.length > 0 && !accept_unchecked_allergens) {
    return refuseUnchecked(rules.unchecked);
  }

  const items = priced(lines);
  const total = totalOf(items);
  // A budget stated in the request is a hard cap (P7).
  if (budget !== undefined && total > budget) {
    return refuse("OVER_BUDGET", `The total is ₹${total}, over the ₹${budget} budget.`, {
      total,
      budget,
    });
  }
  const stated = await statedBudget(tx, userId);
  if (stated !== null && total > stated) return overStatedBudget(total, stated);

  const delivery = { address: profile.address, ...deliveryPoint(profile) };
  const etaMinutes = longestPrep(lines) + travelMinutes(restaurant, delivery);
  const snapshot: Snapshot = {
    restaurantId: restaurant.id,
    items,
    delivery,
    etaMinutes,
    excludeAllergens: exclude_allergens,
    acceptedUnchecked: rules.unchecked,
  };
  const [confirmation] = await tx
    .insert(orderConfirmations)
    .values({
      userId,
      cartVersion: cart.version,
      total,
      snapshot,
      expiresAt: new Date(now.getTime() + CONFIRMATION_TTL_MS),
      createdAt: now,
    })
    .returning();

  const large = total > LARGE_ORDER_RUPEES;
  const warnings: string[] = [];
  // The profile budget is only a default, so going over it is a warning (P7).
  if (profile.budget && total > profile.budget) {
    warnings.push(`This is above your usual budget of ₹${profile.budget}.`);
  }
  if (large) {
    warnings.push("This is above ₹2,000. Ask the user again, then set confirm_large_order.");
  }
  if (rules.unchecked.length > 0) {
    warnings.push(`No allergen data on: ${rules.unchecked.join(", ")}.`);
  }

  return ok({
    confirmation_id: confirmation.id,
    expires_at: confirmation.expiresAt.toISOString(),
    cart_version: cart.version,
    restaurant: { restaurant_id: restaurant.id, name: restaurant.name },
    items: itemViews(items),
    total,
    eta_minutes: etaMinutes,
    delivery_address: profile.address,
    requires_large_order_confirmation: large,
    warnings,
    unchecked_allergens: rules.unchecked,
  });
}

function orderView(order: Order, restaurantName: string, items: Item[], now: Date) {
  const status = statusAt(order, now);
  const over = status === "DELIVERED" || status === "CANCELLED";
  return {
    order_id: order.id,
    status,
    restaurant: { restaurant_id: order.restaurantId, name: restaurantName },
    items: itemViews(items),
    total: order.total,
    eta_minutes: order.etaMinutes,
    minutes_remaining: over
      ? 0
      : Math.ceil((order.deliveredAt.getTime() - now.getTime()) / 60_000),
    can_cancel: !over && status !== "OUT_FOR_DELIVERY",
    delivery_address: order.address,
    placed_at: order.placedAt.toISOString(),
    accepted_at: order.acceptedAt.toISOString(),
    preparing_at: order.preparingAt.toISOString(),
    out_for_delivery_at: order.outForDeliveryAt.toISOString(),
    delivered_at: order.deliveredAt.toISOString(),
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
  };
}

export type OrderView = ReturnType<typeof orderView>;

async function viewOf(db: Db, order: Order, now: Date): Promise<OrderView> {
  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id))
    .orderBy(orderItems.dishId);
  const restaurant = await findRestaurant(db, order.restaurantId);
  return orderView(order, restaurant?.name ?? order.restaurantId, items, now);
}

/** Places the previewed order. Every refusal here leaves the confirmation unused. */
export async function placeOrder(
  ctx: CommerceContext,
  input: PlaceInput,
): Promise<Result<OrderView>> {
  const parsed = parseInput(placeInput, input);
  if (!parsed.ok) return parsed;
  const { confirmation_id, confirm_large_order } = parsed.data;
  const userId = ctx.user.id;
  const now = ctx.now ?? new Date();
  const settings = resolveSettings(ctx.settings);

  const unknown = () => refuse("NOT_FOUND", "No such confirmation. Call preview_order first.");
  const changed = () => refuse("CART_CHANGED", "Your cart changed. Preview the order again.");
  if (!isRecordId(confirmation_id)) return unknown();
  const mine = and(
    eq(orderConfirmations.id, confirmation_id),
    eq(orderConfirmations.userId, userId),
  );

  return atomically<OrderView>(ctx.db, async (tx) => {
    const loaded = await loadProfile(tx, userId);
    if (!loaded.ok) return loaded;
    const profile = loaded.data;
    // The cart lock makes two calls for one user run one after the other.
    const cart = await lockCart(tx, userId);
    const [confirmation] = await tx.select().from(orderConfirmations).where(mine);
    if (!confirmation) return unknown();
    if (confirmation.usedAt) {
      const [order] = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.confirmationId, confirmation.id));
      return refuse("CONFIRMATION_USED", "That confirmation has already been used.", {
        order_id: order?.id,
      });
    }
    if (confirmation.expiresAt <= now) {
      return refuse("CONFIRMATION_EXPIRED", "That confirmation expired. Preview again.");
    }
    if (confirmation.cartVersion !== cart.version) return changed();

    // Profile edits don't change the cart version, so the address is compared here (P6).
    const snapshot = confirmation.snapshot as Snapshot;
    const point = deliveryPoint(profile);
    const { address, lat, lng } = snapshot.delivery;
    if (address !== profile.address || lat !== point.lat || lng !== point.lng) {
      return refuse("DELIVERY_CHANGED", "Your delivery address changed. Preview again.");
    }

    const { restaurant, lines, orderAllergens } = await loadCart(tx, userId);
    if (!restaurant || lines.length === 0) return changed();
    const rules = buildRules(profile, {
      exclude_allergens: [...orderAllergens, ...snapshot.excludeAllergens],
    });
    const refusal = checkOrder(rules, restaurant, lines, now, settings);
    if (refusal) return refusal;
    const unaccepted = rules.unchecked.filter((w) => !snapshot.acceptedUnchecked.includes(w));
    if (unaccepted.length > 0) return refuseUnchecked(unaccepted);

    const items = priced(lines);
    const total = totalOf(items);
    const samePrices = items.every((item) =>
      snapshot.items.some((s) => s.dishId === item.dishId && s.unitPrice === item.unitPrice),
    );
    if (!samePrices || total !== confirmation.total) {
      return refuse("PRICE_CHANGED", "Prices changed. Preview the order again.");
    }
    // One stated since the preview, or by a message still being handled (TW-01).
    const stated = await statedBudget(tx, userId);
    if (stated !== null && total > stated) return overStatedBudget(total, stated);
    if (total > LARGE_ORDER_RUPEES && !confirm_large_order) {
      return refuse(
        "LARGE_ORDER_NOT_CONFIRMED",
        `This order is ₹${total}. Ask the user again, then set confirm_large_order.`,
        { total },
      );
    }

    const [used] = await tx
      .update(orderConfirmations)
      .set({ usedAt: now })
      .where(and(mine, isNull(orderConfirmations.usedAt), gt(orderConfirmations.expiresAt, now)))
      .returning({ id: orderConfirmations.id });
    if (!used) return refuse("CONFIRMATION_USED", "That confirmation has already been used.");

    const prep = longestPrep(lines);
    const travel = travelMinutes(restaurant, point);
    const [order] = await tx
      .insert(orders)
      .values({
        userId,
        restaurantId: restaurant.id,
        confirmationId: confirmation.id,
        total,
        address: profile.address,
        lat: point.lat,
        lng: point.lng,
        etaMinutes: prep + travel,
        placedAt: now,
        ...timeline(now, prep, travel, settings.simSpeed),
      })
      .returning();
    await tx.insert(orderItems).values(items.map((item) => ({ orderId: order.id, ...item })));
    await emptyCart(tx, userId, now);
    await endOrderAllergens(tx, userId);
    return ok(orderView(order, restaurant.name, items, now));
  });
}

/** One order, or the latest one when no id is given. */
export async function trackOrder(
  ctx: CommerceContext,
  input: TrackInput = {},
): Promise<Result<OrderView>> {
  const parsed = parseInput(trackInput, input);
  if (!parsed.ok) return parsed;
  const loaded = await loadProfile(ctx.db, ctx.user.id);
  if (!loaded.ok) return loaded;

  const { order_id } = parsed.data;
  const unknown = () => refuse("NOT_FOUND", order_id ? "No such order." : "You have no orders yet.");
  if (order_id !== undefined && !isRecordId(order_id)) return unknown();
  const mine = eq(orders.userId, ctx.user.id);
  const [order] = await ctx.db
    .select()
    .from(orders)
    .where(order_id ? and(eq(orders.id, order_id), mine) : mine)
    .orderBy(desc(orders.placedAt), desc(orders.id))
    .limit(1);
  if (!order) return unknown();
  return ok(await viewOf(ctx.db, order, ctx.now ?? new Date()));
}

/** The user's recent orders, newest first. Three queries, however many orders there are. */
export async function listOrders(
  ctx: CommerceContext,
  input: ListOrdersInput = {},
): Promise<Result<{ orders: OrderView[] }>> {
  const parsed = parseInput(listOrdersInput, input);
  if (!parsed.ok) return parsed;
  const loaded = await loadProfile(ctx.db, ctx.user.id);
  if (!loaded.ok) return loaded;

  const found = await ctx.db
    .select()
    .from(orders)
    .where(eq(orders.userId, ctx.user.id))
    .orderBy(desc(orders.placedAt), desc(orders.id))
    .limit(parsed.data.limit);
  if (found.length === 0) return ok({ orders: [] });

  const orderIds = found.map((order) => order.id);
  const items = await ctx.db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds))
    .orderBy(orderItems.dishId);
  const places = await ctx.db
    .select(restaurantColumns)
    .from(restaurants)
    .where(inArray(restaurants.id, [...new Set(found.map((order) => order.restaurantId))]));
  const names = new Map(places.map((place) => [place.id, place.name]));

  const now = ctx.now ?? new Date();
  return ok({
    orders: found.map((order) =>
      orderView(
        order,
        names.get(order.restaurantId) ?? order.restaurantId,
        items.filter((item) => item.orderId === order.id),
        now,
      ),
    ),
  });
}

export async function cancelOrder(
  ctx: CommerceContext,
  input: CancelInput,
): Promise<Result<OrderView>> {
  const parsed = parseInput(cancelInput, input);
  if (!parsed.ok) return parsed;
  const loaded = await loadProfile(ctx.db, ctx.user.id);
  if (!loaded.ok) return loaded;

  const { order_id } = parsed.data;
  const unknown = () => refuse("NOT_FOUND", "No such order.");
  if (!isRecordId(order_id)) return unknown();
  const mine = and(eq(orders.id, order_id), eq(orders.userId, ctx.user.id));
  const now = ctx.now ?? new Date();

  // One conditional update, so it can't race the order leaving the kitchen (P10).
  const [cancelled] = await ctx.db
    .update(orders)
    .set({ cancelledAt: now })
    .where(and(mine, isNull(orders.cancelledAt), gt(orders.outForDeliveryAt, now)))
    .returning();
  if (cancelled) return ok(await viewOf(ctx.db, cancelled, now));

  const [order] = await ctx.db.select().from(orders).where(mine);
  if (!order) return unknown();
  if (order.cancelledAt) return refuse("ALREADY_CANCELLED", "That order is already cancelled.");
  const status = statusAt(order, now);
  const where = status === "DELIVERED" ? "delivered" : "out for delivery";
  return refuse("TOO_LATE_TO_CANCEL", `The order is ${where}, so it can't be cancelled.`, {
    status,
  });
}
