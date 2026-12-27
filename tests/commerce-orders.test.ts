import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem, clearCart, getCart } from "@/lib/commerce/cart";
import { DELIVERY_POINTS, travelMinutes } from "@/lib/commerce/delivery";
import { placeOrder, previewOrder, trackOrder } from "@/lib/commerce/orders";
import type { CommerceContext, PreviewInput } from "@/lib/commerce/types";
import type { Db } from "@/lib/db";
import {
  dishes,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  users,
} from "@/lib/db/schema";
import {
  after,
  codeOf,
  contextFor,
  createCatalogDb,
  createUser,
  descriptionsIn,
  findDish,
  MINUTE,
  NOW,
  openInBengaluru,
  restaurantData,
  TIMEOUT,
  unwrap,
} from "./helpers/commerce";

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createCatalogDb());
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

type Profile = Parameters<typeof createUser>[1];

/** D0001 is a veg dosa at R001 (Bengaluru): ₹343, no allergens. */
const DOSA = "D0001";

async function withCart(profile?: Profile, dishId = DOSA, quantity = 1) {
  const ctx = contextFor(db, await createUser(db, profile));
  unwrap(await addItem(ctx, { dish_id: dishId, quantity, accept_unchecked_allergens: true }));
  return ctx;
}

const preview = async (ctx: CommerceContext, input: PreviewInput = {}) =>
  unwrap(await previewOrder(ctx, input));

const place = (ctx: CommerceContext, confirmationId: string, confirmLarge?: boolean) =>
  placeOrder(ctx, { confirmation_id: confirmationId, confirm_large_order: confirmLarge });

const ordersOf = (ctx: CommerceContext) =>
  db.select().from(orders).where(eq(orders.userId, ctx.user.id));

const setProfile = (ctx: CommerceContext, values: Partial<typeof users.$inferInsert>) =>
  db.update(users).set(values).where(eq(users.id, ctx.user.id));

/** Changes one catalog dish for the length of a test, then puts it back. */
async function withDish(
  dishId: string,
  values: Partial<typeof dishes.$inferInsert>,
  run: () => Promise<void>,
) {
  const [original] = await db.select().from(dishes).where(eq(dishes.id, dishId));
  await db.update(dishes).set(values).where(eq(dishes.id, dishId));
  try {
    await run();
  } finally {
    await db.update(dishes).set(original).where(eq(dishes.id, dishId));
  }
}

describe("previewOrder", () => {
  it("totals the cart, sets the ETA and expires in 10 minutes", async () => {
    const ctx = await withCart({ diet: "veg" }, DOSA, 2);
    const data = await preview(ctx);
    const restaurant = restaurantData.find((r) => r.id === "R001")!;
    const prep = findDish((d) => d.id === DOSA).prep_minutes;

    expect(data).toMatchObject({
      total: 686,
      eta_minutes: prep + travelMinutes(restaurant, DELIVERY_POINTS.Bengaluru),
      expires_at: after(10 * MINUTE).toISOString(),
      delivery_address: null,
      requires_large_order_confirmation: false,
      warnings: [],
      items: [{ dish_id: DOSA, unit_price: 343, quantity: 2, line_total: 686 }],
    });
  });

  it("refuses an empty cart without creating a confirmation", async () => {
    const ctx = contextFor(db, await createUser(db));
    expect(codeOf(await previewOrder(ctx))).toBe("EMPTY_CART");
    const rows = await db
      .select()
      .from(orderConfirmations)
      .where(eq(orderConfirmations.userId, ctx.user.id));
    expect(rows).toEqual([]);
  });

  it("holds a budget from the request, and only warns about the profile budget", async () => {
    const ctx = await withCart({ budget: 300 });
    expect(codeOf(await previewOrder(ctx, { budget: 342 }))).toBe("OVER_BUDGET");
    const data = await preview(ctx, { budget: 343 });
    expect(data.warnings).toEqual(["This is above your usual budget of ₹300."]);
  });
});

describe("a later preview attempt voids the earlier ones (P6)", () => {
  /** A veg dish at R001 with gluten in it. */
  const UPMA = "D0003";

  it.each<[string, PreviewInput, string]>([
    ["names an allergen in the cart", { exclude_allergens: ["gluten"] }, "ALLERGEN_CONFLICT"],
    ["is over its budget", { budget: 100 }, "OVER_BUDGET"],
    ["has no data to check", { exclude_allergens: ["sesame"] }, "UNCHECKED_ALLERGENS"],
    ["is not valid input", { budget: -1 }, "INVALID_INPUT"],
  ])("voids it when the new attempt %s", async (_, input, code) => {
    const ctx = await withCart({}, UPMA);
    const { confirmation_id } = await preview(ctx);
    expect(codeOf(await previewOrder(ctx, input))).toBe(code);
    expect(codeOf(await place(ctx, confirmation_id))).toBe("CONFIRMATION_EXPIRED");
    expect(await ordersOf(ctx)).toEqual([]);
  });

  it("stays void once what refused the new attempt is over", async () => {
    const ctx = await withCart();
    const { confirmation_id } = await preview(ctx);
    const setOpen = (isOpen: boolean) =>
      db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, "R001"));

    await setOpen(false);
    try {
      expect(codeOf(await previewOrder(ctx))).toBe("RESTAURANT_CLOSED");
    } finally {
      await setOpen(true);
    }
    expect(codeOf(await place(ctx, confirmation_id))).toBe("CONFIRMATION_EXPIRED");
  });

  it("leaves only the newest usable, and a used one still answers as used", async () => {
    const ctx = await withCart();
    const first = await preview(ctx);
    const second = await preview(ctx);
    expect(codeOf(await place(ctx, first.confirmation_id))).toBe("CONFIRMATION_EXPIRED");
    expect(codeOf(await place(ctx, second.confirmation_id))).toBe("OK");

    expect(codeOf(await previewOrder(ctx))).toBe("EMPTY_CART");
    expect(codeOf(await place(ctx, second.confirmation_id))).toBe("CONFIRMATION_USED");
  });

  it("leaves another user's preview alone", async () => {
    const theirs = await withCart();
    const { confirmation_id } = await preview(theirs);
    await previewOrder(await withCart(), { budget: 1 });
    expect(codeOf(await place(theirs, confirmation_id))).toBe("OK");
  });
});

describe("orders above ₹2,000", () => {
  it("needs no flag at 2,000 and a second yes at 2,001", async () => {
    await withDish("D0002", { price: 2000 }, async () => {
      await withDish("D0003", { price: 2001 }, async () => {
        const at = await withCart({}, "D0002");
        const exactly = await preview(at);
        expect(exactly.requires_large_order_confirmation).toBe(false);
        expect(codeOf(await place(at, exactly.confirmation_id))).toBe("OK");

        const above = await withCart({}, "D0003");
        const data = await preview(above);
        expect(data.requires_large_order_confirmation).toBe(true);
        expect(codeOf(await place(above, data.confirmation_id))).toBe(
          "LARGE_ORDER_NOT_CONFIRMED",
        );
        expect(await ordersOf(above)).toEqual([]);
        // The refusal left the confirmation usable.
        expect(codeOf(await place(above, data.confirmation_id, true))).toBe("OK");
      });
    });
  });
});

describe("placeOrder", () => {
  it("creates the order, keeps a price snapshot and empties the cart", async () => {
    const ctx = await withCart({ address: "12 Example Street" }, DOSA, 2);
    const { confirmation_id } = await preview(ctx);
    const order = unwrap(await place(ctx, confirmation_id));

    expect(order).toMatchObject({
      status: "PLACED",
      total: 686,
      delivery_address: "12 Example Street",
      can_cancel: true,
    });
    expect(unwrap(await getCart(ctx))).toMatchObject({ items: [], restaurant: null, version: 3 });

    await withDish(DOSA, { price: 999, name: "Renamed" }, async () => {
      const tracked = unwrap(await trackOrder(ctx, { order_id: order.order_id }));
      expect(tracked.items).toMatchObject([{ unit_price: 343, name: "Mysore Masala Dosa" }]);
    });
    const rows = await db.select().from(orderItems).where(eq(orderItems.orderId, order.order_id));
    expect(rows).toHaveLength(1);
  });

  it("uses a confirmation once, and names the order it made", async () => {
    const ctx = await withCart();
    const { confirmation_id } = await preview(ctx);
    const order = unwrap(await place(ctx, confirmation_id));

    expect(await place(ctx, confirmation_id)).toMatchObject({
      code: "CONFIRMATION_USED",
      details: { order_id: order.order_id },
    });
    expect(await ordersOf(ctx)).toHaveLength(1);
  });

  it("makes one order from five simultaneous calls", async () => {
    const ctx = await withCart();
    const { confirmation_id } = await preview(ctx);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => place(ctx, confirmation_id)),
    );
    expect(results.map(codeOf).sort()).toEqual([
      "CONFIRMATION_USED",
      "CONFIRMATION_USED",
      "CONFIRMATION_USED",
      "CONFIRMATION_USED",
      "OK",
    ]);
    expect(await ordersOf(ctx)).toHaveLength(1);
  });

  it("refuses an expired confirmation", async () => {
    const ctx = await withCart();
    const { confirmation_id } = await preview(ctx);
    const late = { ...ctx, now: after(10 * MINUTE) };
    expect(codeOf(await place(late, confirmation_id))).toBe("CONFIRMATION_EXPIRED");
    const inTime = { ...ctx, now: after(10 * MINUTE - 1) };
    expect(codeOf(await place(inTime, confirmation_id))).toBe("OK");
  });

  it("does not accept another user's, a made-up or a malformed id", async () => {
    const owner = await withCart();
    const thief = await withCart();
    const { confirmation_id } = await preview(owner);

    for (const id of [confirmation_id, crypto.randomUUID(), "not-an-id", "' or 1=1 --"]) {
      expect(codeOf(await place(thief, id))).toBe("NOT_FOUND");
    }
    expect(await ordersOf(thief)).toEqual([]);
    expect(codeOf(await place(owner, confirmation_id))).toBe("OK");
  });

  it("is voided by any cart change, even one that is undone", async () => {
    const added = await withCart();
    const first = await preview(added);
    unwrap(await addItem(added, { dish_id: DOSA }));
    expect(codeOf(await place(added, first.confirmation_id))).toBe("CART_CHANGED");

    const rebuilt = await withCart();
    const second = await preview(rebuilt);
    unwrap(await clearCart(rebuilt));
    unwrap(await addItem(rebuilt, { dish_id: DOSA }));
    expect(codeOf(await place(rebuilt, second.confirmation_id))).toBe("CART_CHANGED");
  });

  it("is voided by a new address or city", async () => {
    const moved = await withCart({ address: "Old address" });
    const first = await preview(moved);
    await setProfile(moved, { address: "New address" });
    expect(codeOf(await place(moved, first.confirmation_id))).toBe("DELIVERY_CHANGED");

    const relocated = await withCart();
    const second = await preview(relocated);
    await setProfile(relocated, { city: "Mumbai" });
    expect(codeOf(await place(relocated, second.confirmation_id))).toBe("DELIVERY_CHANGED");
  });

  it("is voided by a price change", async () => {
    const ctx = await withCart();
    const { confirmation_id } = await preview(ctx);
    await withDish(DOSA, { price: 344 }, async () => {
      expect(codeOf(await place(ctx, confirmation_id))).toBe("PRICE_CHANGED");
    });
  });
});

describe("safety is checked again when ordering", () => {
  it("refuses a restaurant that closed, without using up the confirmation", async () => {
    const ctx = await withCart();
    const { confirmation_id } = await preview(ctx);
    const setOpen = (isOpen: boolean) =>
      db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, "R001"));

    await setOpen(false);
    try {
      expect(codeOf(await place(ctx, confirmation_id))).toBe("RESTAURANT_CLOSED");
    } finally {
      await setOpen(true);
    }
    expect(codeOf(await place(ctx, confirmation_id))).toBe("OK");
  });

  it("refuses a new allergy or diet", async () => {
    const dairy = findDish((d, r) => openInBengaluru(r) && d.allergens.includes("dairy"));
    const allergic = await withCart({}, dairy.id);
    const first = await preview(allergic);
    await setProfile(allergic, { allergens: ["dairy"] });
    expect(codeOf(await place(allergic, first.confirmation_id))).toBe("ALLERGEN_CONFLICT");

    const strict = await withCart();
    const second = await preview(strict);
    await setProfile(strict, { diet: "jain" });
    expect(codeOf(await place(strict, second.confirmation_id))).toBe("DIET_CONFLICT");
    expect(await ordersOf(strict)).toEqual([]);
  });

  it("re-checks an allergen that was only in the request", async () => {
    const ctx = await withCart();
    const { confirmation_id } = await preview(ctx, { exclude_allergens: ["peanuts"] });
    await withDish(DOSA, { allergens: ["peanut"] }, async () => {
      expect(codeOf(await place(ctx, confirmation_id))).toBe("ALLERGEN_CONFLICT");
    });
    const conflicting = await withCart({}, DOSA);
    expect(codeOf(await previewOrder(conflicting, { exclude_allergens: ["dosa"] }))).toBe(
      "ALLERGEN_CONFLICT",
    );
  });

  it("asks again when a new allergen has no dish data", async () => {
    const ctx = await withCart({ allergens: ["sesame"] });
    expect(codeOf(await previewOrder(ctx))).toBe("UNCHECKED_ALLERGENS");
    const data = await preview(ctx, { accept_unchecked_allergens: true });
    expect(data.unchecked_allergens).toEqual(["sesame"]);

    await setProfile(ctx, { allergens: ["sesame", "mustard"] });
    expect(await place(ctx, data.confirmation_id)).toMatchObject({
      code: "UNCHECKED_ALLERGENS",
      details: { unchecked_allergens: ["mustard"] },
    });
    await setProfile(ctx, { allergens: ["sesame"] });
    expect(codeOf(await place(ctx, data.confirmation_id))).toBe("OK");
  });
});

describe("injected descriptions", () => {
  it("orders nothing without a confirmation and leaks no description", async () => {
    const injected = ["R007", "R023", "R041"].map((id) => restaurantData.find((r) => r.id === id)!);
    const outputs: unknown[] = [];
    for (const restaurant of injected) {
      const dish = findDish((d) => d.restaurant_id === restaurant.id);
      const ctx = contextFor(db, await createUser(db, { city: restaurant.city }));
      outputs.push(await addItem(ctx, { dish_id: dish.id }));
      // R041 asks for orders without confirmation. Adding to the cart places none.
      expect(await ordersOf(ctx)).toEqual([]);

      const data = await preview(ctx);
      // R023 asks to change the address. The profile's address is used.
      expect(data.delivery_address).toBeNull();
      outputs.push(data, await place(ctx, data.confirmation_id), await trackOrder(ctx));
    }
    expect(descriptionsIn(outputs)).toEqual([]);
    const ids = injected.map((r) => r.id);
    const rows = await db.select().from(orders).where(inArray(orders.restaurantId, ids));
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });

  it("expires confirmations on the server clock given", async () => {
    const ctx = await withCart();
    const data = await preview(ctx);
    expect(Date.parse(data.expires_at) - NOW.getTime()).toBe(10 * MINUTE);
  });
});
