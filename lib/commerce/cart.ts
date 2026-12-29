import { and, count, eq, sql } from "drizzle-orm";
import type { Db } from "../db";
import { cartItems, carts, dishes, genieState } from "../db/schema";
import { withoutGrammar } from "../genie/intent";
import { normalizeAllergens } from "./allergens";
import {
  deliveryPoint,
  resolveSettings,
  travelMinutes,
  type Settings,
} from "./delivery";
import { markOfferStale } from "./offers";
import {
  buildRules,
  dishAllergens,
  dishBlocks,
  findRestaurant,
  loadProfile,
  refuseBlocks,
  refuseUnchecked,
  restaurantBlocks,
  type Block,
  type Dish,
  type Profile,
  type Restaurant,
  type Rules,
} from "./safety";
import { restaurantView, type RestaurantView } from "./search";
import {
  addItemInput,
  atomically,
  MAX_QUANTITY,
  ok,
  parseInput,
  refuse,
  removeItemInput,
  setQuantityInput,
  type AddItemInput,
  type CommerceContext,
  type Refusal,
  type RemoveItemInput,
  type Result,
  type SetQuantityInput,
} from "./types";

export interface CartLine {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  allergens: string[];
  /** Set when the profile or catalog changed after the dish was added. */
  blocked: Block[];
}

export interface CartView {
  restaurant: RestaurantView | null;
  items: CartLine[];
  total: number;
  eta_minutes: number | null;
  version: number;
  unchecked_allergens: string[];
  /** Named for this order only, on top of the profile's. Absent when there are none (P36). */
  order_allergens?: string[];
}

/** Makes sure the cart row exists and holds it until the transaction ends. */
export async function lockCart(tx: Db, userId: string) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart;
}

/** The allergens to avoid for the current order only (P36). */
export async function orderAllergens(db: Db, userId: string): Promise<string[]> {
  const [row] = await db
    .select({ words: genieState.orderAllergens })
    .from(genieState)
    .where(eq(genieState.userId, userId));
  // Words an earlier reading recorded by mistake, such as "aur", are dropped here (TW-02).
  return withoutGrammar(row?.words ?? []);
}

export async function loadCart(db: Db, userId: string) {
  // Joined, so reading the cart still costs no extra round trip.
  const [row] = await db
    .select({ cart: carts, words: genieState.orderAllergens })
    .from(carts)
    .leftJoin(genieState, eq(genieState.userId, carts.userId))
    .where(eq(carts.userId, userId));
  const cart = row?.cart;
  const lines = await db
    .select({ dish: dishes, quantity: cartItems.quantity })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, userId))
    .orderBy(dishes.id);
  const restaurant = cart?.restaurantId ? await findRestaurant(db, cart.restaurantId) : null;
  const orderAllergens = withoutGrammar(row?.words ?? []);
  return { version: cart?.version ?? 1, restaurant, lines, orderAllergens };
}

/** Every change to a cart goes through here, so the version always moves with it. */
async function saveCart(tx: Db, userId: string, restaurantId: string | null, now: Date) {
  await tx
    .update(carts)
    .set({ restaurantId, version: sql`${carts.version} + 1`, updatedAt: now })
    .where(eq(carts.userId, userId));
  await markOfferStale(tx, userId);
}

/**
 * For a placed order, a cleared cart or a switch of restaurant. The row stays, so the version
 * never restarts and an old confirmation can't match again. What was named for this order
 * stays too (P36).
 */
export async function emptyCart(tx: Db, userId: string, now: Date) {
  await tx.delete(cartItems).where(eq(cartItems.userId, userId));
  await saveCart(tx, userId, null, now);
}

/** A placed order ends what was named for it. Otherwise only the user lifts it (P36). */
export async function endOrderAllergens(tx: Db, userId: string) {
  await tx.update(genieState).set({ orderAllergens: [] }).where(eq(genieState.userId, userId));
}

export interface AllergyChange {
  add: string[];
  /** The words to lift, or every one of them. */
  lift: string[] | "all";
}

/**
 * Records what the user said to avoid, or to stop avoiding, for this order. The profile is
 * never written. If what may be ordered changes, so does the cart version, which voids every
 * preview of the cart.
 */
export function setOrderAllergens(
  ctx: CommerceContext,
  { add, lift }: AllergyChange,
): Promise<Result<{ added: string[]; lifted: string[] }>> {
  const userId = ctx.user.id;
  const now = ctx.now ?? new Date();
  return atomically<{ added: string[]; lifted: string[] }>(ctx.db, async (tx) => {
    const loaded = await loadProfile(tx, userId);
    if (!loaded.ok) return loaded;
    const cart = await lockCart(tx, userId);
    const before = await orderAllergens(tx, userId);
    const kept = lift === "all" ? [] : before.filter((word) => !lift.includes(word));
    const next = normalizeAllergens([...kept, ...add]).slice(0, 20);
    const inForce = (words: string[]) =>
      normalizeAllergens([...loaded.data.allergens, ...words]);
    const was = inForce(before);
    const is = inForce(next);
    const added = is.filter((word) => !was.includes(word));
    const lifted = was.filter((word) => !is.includes(word));

    if (next.join() !== before.join()) {
      await tx
        .insert(genieState)
        .values({ userId, chatId: "", turnId: "", orderAllergens: next })
        .onConflictDoUpdate({ target: genieState.userId, set: { orderAllergens: next } });
      if (added.length > 0 || lifted.length > 0) {
        await saveCart(tx, userId, cart.restaurantId, now);
      }
    }
    return ok({ added, lifted });
  });
}

function cartView(
  cart: Awaited<ReturnType<typeof loadCart>>,
  profile: Profile,
  rules: Rules,
  now: Date,
  settings: Settings,
): CartView {
  const { restaurant, lines } = cart;
  const items = lines.map(({ dish, quantity }) => ({
    dish_id: dish.id,
    name: dish.name,
    unit_price: dish.price,
    quantity,
    line_total: dish.price * quantity,
    allergens: dishAllergens(dish),
    blocked: dishBlocks(rules, dish),
  }));
  const eta =
    restaurant && restaurant.city === profile.city && lines.length > 0
      ? Math.max(...lines.map((line) => line.dish.prepMinutes)) +
        travelMinutes(restaurant, deliveryPoint(profile))
      : null;
  return {
    restaurant:
      restaurant &&
      restaurantView(restaurant, restaurantBlocks(rules, restaurant, now, settings)),
    items,
    total: items.reduce((sum, item) => sum + item.line_total, 0),
    eta_minutes: eta,
    version: cart.version,
    unchecked_allergens: rules.unchecked,
    ...(cart.orderAllergens.length > 0 && { order_allergens: cart.orderAllergens }),
  };
}

export async function getCart(ctx: CommerceContext): Promise<Result<CartView>> {
  const loaded = await loadProfile(ctx.db, ctx.user.id);
  if (!loaded.ok) return loaded;
  const cart = await loadCart(ctx.db, ctx.user.id);
  const now = ctx.now ?? new Date();
  const rules = buildRules(loaded.data, { exclude_allergens: cart.orderAllergens });
  return ok(cartView(cart, loaded.data, rules, now, resolveSettings(ctx.settings)));
}

interface Step {
  tx: Db;
  cart: typeof carts.$inferSelect;
  rules: Rules;
  /** Named for this order only (P36). */
  avoid: string[];
  now: Date;
  settings: Settings;
}

/** Runs one change on the locked cart and returns the cart as it then stands. */
function changeCart(
  ctx: CommerceContext,
  excluded: string[] | undefined,
  change: (step: Step) => Promise<Refusal | null>,
): Promise<Result<CartView>> {
  const now = ctx.now ?? new Date();
  const settings = resolveSettings(ctx.settings);
  return atomically<CartView>(ctx.db, async (tx) => {
    const loaded = await loadProfile(tx, ctx.user.id);
    if (!loaded.ok) return loaded;
    const cart = await lockCart(tx, ctx.user.id);
    const avoid = await orderAllergens(tx, ctx.user.id);
    const rulesFor = (words: string[]) =>
      buildRules(loaded.data, { exclude_allergens: [...words, ...(excluded ?? [])] });
    const refusal = await change({ tx, cart, rules: rulesFor(avoid), avoid, now, settings });
    if (refusal) return refusal;
    const after = await loadCart(tx, ctx.user.id);
    const rules = rulesFor(after.orderAllergens);
    return ok(cartView(after, loaded.data, rules, now, settings));
  });
}

async function findDish(db: Db, dishId: string) {
  const [dish] = await db.select().from(dishes).where(eq(dishes.id, dishId));
  if (!dish) return null;
  const restaurant = await findRestaurant(db, dish.restaurantId);
  return restaurant && { dish, restaurant };
}

/** The checks for putting more of a dish into the cart. */
function checkAdding(
  step: Step,
  found: { dish: Dish; restaurant: Restaurant },
  acceptedUnchecked: boolean | undefined,
): Refusal | null {
  const { rules, now, settings } = step;
  const blocks = [
    ...restaurantBlocks(rules, found.restaurant, now, settings),
    ...dishBlocks(rules, found.dish),
  ];
  if (blocks.length > 0) return refuseBlocks(blocks, { dish_id: found.dish.id });
  if (rules.unchecked.length > 0 && !acceptedUnchecked) return refuseUnchecked(rules.unchecked);
  return null;
}

const line = (userId: string, dishId: string) =>
  and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId));

async function quantityInCart(db: Db, userId: string, dishId: string) {
  const [row] = await db
    .select({ quantity: cartItems.quantity })
    .from(cartItems)
    .where(line(userId, dishId));
  return row?.quantity ?? 0;
}

const overLimit = (inCart: number) =>
  refuse("QUANTITY_LIMIT", `A cart holds at most ${MAX_QUANTITY} of one dish.`, {
    in_cart: inCart,
    max: MAX_QUANTITY,
  });

/**
 * With `replaceCart` the cart is emptied and the dish added in one transaction, so a refused
 * dish leaves the cart as it was. The dish is checked before anything is emptied.
 */
export async function addItem(
  ctx: CommerceContext,
  input: AddItemInput,
  { replaceCart = false }: { replaceCart?: boolean } = {},
): Promise<Result<CartView>> {
  const parsed = parseInput(addItemInput, input);
  if (!parsed.ok) return parsed;
  const { dish_id, quantity, exclude_allergens, accept_unchecked_allergens } = parsed.data;
  const userId = ctx.user.id;

  return changeCart(ctx, exclude_allergens, async (step) => {
    const { tx, cart, now } = step;
    const found = await findDish(tx, dish_id);
    if (!found) return refuse("NOT_FOUND", "No such dish.");
    const refusal = checkAdding(step, found, accept_unchecked_allergens);
    if (refusal) return refusal;

    const { restaurant } = found;
    if (!replaceCart && cart.restaurantId && cart.restaurantId !== restaurant.id) {
      const current = await findRestaurant(tx, cart.restaurantId);
      return refuse(
        "DIFFERENT_RESTAURANT",
        `Your cart has dishes from ${current?.name}. Clear it before ordering from ${restaurant.name}.`,
        { cart_restaurant_id: cart.restaurantId },
      );
    }
    const inCart = replaceCart ? 0 : await quantityInCart(tx, userId, dish_id);
    if (inCart + quantity > MAX_QUANTITY) return overLimit(inCart);
    if (replaceCart) await emptyCart(tx, userId, now);

    await tx
      .insert(cartItems)
      .values({ userId, dishId: dish_id, quantity })
      .onConflictDoUpdate({
        target: [cartItems.userId, cartItems.dishId],
        set: { quantity: inCart + quantity },
      });
    await saveCart(tx, userId, restaurant.id, now);
    return null;
  });
}

/** Lowering and removing are always allowed. Raising a quantity is checked like adding. */
export async function setQuantity(
  ctx: CommerceContext,
  input: SetQuantityInput,
): Promise<Result<CartView>> {
  const parsed = parseInput(setQuantityInput, input);
  if (!parsed.ok) return parsed;
  const { dish_id, quantity, exclude_allergens, accept_unchecked_allergens } = parsed.data;
  const userId = ctx.user.id;

  return changeCart(ctx, exclude_allergens, async (step) => {
    const { tx, cart, now } = step;
    const inCart = await quantityInCart(tx, userId, dish_id);
    if (inCart === 0) return refuse("NOT_IN_CART", "That dish is not in your cart.");
    if (quantity > MAX_QUANTITY) return overLimit(inCart);
    if (quantity === inCart) return null;
    if (quantity > inCart) {
      const found = await findDish(tx, dish_id);
      if (!found) return refuse("NOT_FOUND", "No such dish.");
      const refusal = checkAdding(step, found, accept_unchecked_allergens);
      if (refusal) return refusal;
    }

    if (quantity === 0) await tx.delete(cartItems).where(line(userId, dish_id));
    else await tx.update(cartItems).set({ quantity }).where(line(userId, dish_id));
    const [left] = await tx
      .select({ value: count() })
      .from(cartItems)
      .where(eq(cartItems.userId, userId));
    await saveCart(tx, userId, left.value > 0 ? cart.restaurantId : null, now);
    return null;
  });
}

export async function removeItem(
  ctx: CommerceContext,
  input: RemoveItemInput,
): Promise<Result<CartView>> {
  const parsed = parseInput(removeItemInput, input);
  if (!parsed.ok) return parsed;
  return setQuantity(ctx, { dish_id: parsed.data.dish_id, quantity: 0 });
}

export function clearCart(ctx: CommerceContext): Promise<Result<CartView>> {
  return changeCart(ctx, undefined, async ({ tx, cart, now }) => {
    if (cart.restaurantId) await emptyCart(tx, ctx.user.id, now);
    return null;
  });
}
