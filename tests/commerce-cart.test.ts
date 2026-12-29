import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addItem,
  clearCart,
  getCart,
  removeItem,
  setOrderAllergens,
  setQuantity,
} from "@/lib/commerce/cart";
import { placeOrder, previewOrder } from "@/lib/commerce/orders";
import { getMenu } from "@/lib/commerce/search";
import type { Db } from "@/lib/db";
import { carts, genieState, users } from "@/lib/db/schema";
import {
  codeOf,
  contextFor,
  createCatalogDb,
  createUser,
  findDish,
  openInBengaluru,
  restaurantOf,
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

const shopper = async (profile?: Profile) => contextFor(db, await createUser(db, profile));

/** D0001 is a veg dosa at R001 (Bengaluru): ₹343, no allergens, not jain. */
const DOSA = "D0001";

describe("cart changes", () => {
  it("adds, updates, removes and counts one version per change", async () => {
    const ctx = await shopper({ diet: "veg" });
    expect(unwrap(await getCart(ctx))).toMatchObject({
      restaurant: null,
      items: [],
      total: 0,
      eta_minutes: null,
      version: 1,
    });

    let cart = unwrap(await addItem(ctx, { dish_id: DOSA }));
    expect(cart).toMatchObject({ total: 343, version: 2 });
    expect(cart.restaurant?.restaurant_id).toBe("R001");
    cart = unwrap(await addItem(ctx, { dish_id: DOSA }));
    expect(cart).toMatchObject({ total: 686, version: 3 });
    expect(cart.items).toMatchObject([{ dish_id: DOSA, quantity: 2, line_total: 686 }]);

    cart = unwrap(await setQuantity(ctx, { dish_id: DOSA, quantity: 5 }));
    expect(cart.version).toBe(4);
    cart = unwrap(await setQuantity(ctx, { dish_id: DOSA, quantity: 5 }));
    expect(cart.version).toBe(4); // nothing changed
    cart = unwrap(await removeItem(ctx, { dish_id: DOSA }));
    expect(cart).toMatchObject({ restaurant: null, items: [], total: 0, version: 5 });
    expect(unwrap(await clearCart(ctx)).version).toBe(5); // already empty
    expect(codeOf(await removeItem(ctx, { dish_id: DOSA }))).toBe("NOT_IN_CART");
  });

  it("holds one restaurant at a time", async () => {
    const ctx = await shopper();
    const other = findDish((d, r) => openInBengaluru(r) && r.id !== "R001");
    unwrap(await addItem(ctx, { dish_id: DOSA }));

    const refused = await addItem(ctx, { dish_id: other.id });
    expect(codeOf(refused)).toBe("DIFFERENT_RESTAURANT");
    expect(unwrap(await getCart(ctx))).toMatchObject({ version: 2, total: 343 });

    expect(unwrap(await clearCart(ctx)).version).toBe(3);
    expect(unwrap(await addItem(ctx, { dish_id: other.id })).restaurant?.restaurant_id).toBe(
      other.restaurant_id,
    );
  });

  it("caps a dish at 50 and refuses rather than trims", async () => {
    const ctx = await shopper();
    unwrap(await addItem(ctx, { dish_id: DOSA, quantity: 50 }));
    expect(codeOf(await addItem(ctx, { dish_id: DOSA }))).toBe("QUANTITY_LIMIT");
    expect(codeOf(await setQuantity(ctx, { dish_id: DOSA, quantity: 51 }))).toBe(
      "QUANTITY_LIMIT",
    );
    unwrap(await setQuantity(ctx, { dish_id: DOSA, quantity: 49 }));
    expect(codeOf(await addItem(ctx, { dish_id: DOSA, quantity: 2 }))).toBe("QUANTITY_LIMIT");
    const cart = unwrap(await addItem(ctx, { dish_id: DOSA }));
    expect(cart.items[0].quantity).toBe(50);
    expect(cart.version).toBe(4); // three changes; refusals add none
  });

  it("rejects bad input and unknown dishes", async () => {
    const ctx = await shopper();
    for (const quantity of [0, -1, 1.5]) {
      expect(codeOf(await addItem(ctx, { dish_id: DOSA, quantity }))).toBe("INVALID_INPUT");
    }
    expect(codeOf(await addItem(ctx, { dish_id: "D9999" }))).toBe("NOT_FOUND");
  });

  it("counts parallel adds one by one", async () => {
    const ctx = await shopper();
    await Promise.all(Array.from({ length: 10 }, () => addItem(ctx, { dish_id: DOSA })));
    const cart = unwrap(await getCart(ctx));
    expect(cart.items[0].quantity).toBe(10);
    expect(cart.version).toBe(11);
  });
});

describe("guardrails when adding", () => {
  const closed = findDish((_, r) => r.city === "Bengaluru" && !r.is_open);
  const elsewhere = findDish((_, r) => r.city === "Mumbai" && r.is_open);
  const meat = findDish((d, r) => openInBengaluru(r) && d.veg_type === "nonveg");
  const peanut = findDish((d, r) => openInBengaluru(r) && d.allergens.includes("peanut"));
  const dairy = findDish((d, r) => openInBengaluru(r) && d.allergens.includes("dairy"));
  const fish = findDish((d, r) => r.is_open && d.name.startsWith("Fish Fry"));

  it.each([
    ["a closed restaurant", {}, closed.id, "RESTAURANT_CLOSED"],
    ["another city", {}, elsewhere.id, "OTHER_CITY"],
    ["meat for a vegetarian", { diet: "veg" as const }, meat.id, "DIET_CONFLICT"],
    ["a non-jain dish for a jain", { diet: "jain" as const }, DOSA, "DIET_CONFLICT"],
    ["a listed allergen", { allergens: ["peanut"] }, peanut.id, "ALLERGEN_CONFLICT"],
    ["a synonym", { allergens: ["milk"] }, dairy.id, "ALLERGEN_CONFLICT"],
  ])("refuses %s and changes nothing", async (_, profile, dishId, code) => {
    const ctx = await shopper(profile);
    expect(codeOf(await addItem(ctx, { dish_id: dishId }))).toBe(code);
    expect(await db.select().from(carts).where(eq(carts.userId, ctx.user.id))).toEqual([]);
  });

  it("refuses Fish Fry for a fish allergy", async () => {
    const ctx = await shopper({ allergens: ["fish"], city: restaurantOf(fish).city });
    expect(codeOf(await addItem(ctx, { dish_id: fish.id }))).toBe("ALLERGEN_CONFLICT");
  });

  it("applies an allergen named only in the request", async () => {
    const ctx = await shopper();
    const refused = await addItem(ctx, { dish_id: dairy.id, exclude_allergens: ["lactose"] });
    expect(codeOf(refused)).toBe("ALLERGEN_CONFLICT");
    expect(codeOf(await addItem(ctx, { dish_id: dairy.id }))).toBe("OK");
  });

  it("asks before adding when an allergen has no dish data", async () => {
    const ctx = await shopper({ allergens: ["sesame"] });
    const refused = await addItem(ctx, { dish_id: DOSA });
    expect(refused).toMatchObject({
      code: "UNCHECKED_ALLERGENS",
      details: { unchecked_allergens: ["sesame"] },
    });
    const cart = unwrap(
      await addItem(ctx, { dish_id: DOSA, accept_unchecked_allergens: true }),
    );
    expect(cart.unchecked_allergens).toEqual(["sesame"]);

    expect(codeOf(await setQuantity(ctx, { dish_id: DOSA, quantity: 2 }))).toBe(
      "UNCHECKED_ALLERGENS",
    );
    expect(codeOf(await removeItem(ctx, { dish_id: DOSA }))).toBe("OK");
  });

  it.each([
    ["peanut allergy", "peanut"],
    ["gluten free", "gluten"],
  ])("blocks what %j names, even with acceptance", async (phrase, allergen) => {
    const unsafe = findDish((d, r) => openInBengaluru(r) && d.allergens.includes(allergen));
    const ctx = await shopper({ allergens: [phrase] });
    const refused = await addItem(ctx, { dish_id: unsafe.id, accept_unchecked_allergens: true });
    expect(codeOf(refused)).toBe("ALLERGEN_CONFLICT");
    // The entry itself is still unverified, so even a safe dish needs acceptance.
    expect(codeOf(await addItem(ctx, { dish_id: DOSA }))).toBe("UNCHECKED_ALLERGENS");
  });

  it("never lets acceptance override a name match", async () => {
    const ctx = await shopper({ allergens: ["dosa"] });
    const refused = await addItem(ctx, { dish_id: DOSA, accept_unchecked_allergens: true });
    expect(codeOf(refused)).toBe("ALLERGEN_CONFLICT");
  });

  it("enforces opening hours when switched on", async () => {
    const ctx = await shopper();
    const night = { ...ctx, now: new Date("2027-01-01T20:00:00Z") };
    const enforced = { ...night, settings: { enforceOpeningHours: true, simSpeed: 1 } };
    expect(codeOf(await addItem(enforced, { dish_id: DOSA }))).toBe("OUTSIDE_OPENING_HOURS");
    expect(codeOf(await addItem(night, { dish_id: DOSA }))).toBe("OK");
  });

  it("flags a line that became unsafe, and only lets it shrink", async () => {
    const ctx = await shopper();
    unwrap(await addItem(ctx, { dish_id: dairy.id, quantity: 3 }));
    await db.update(users).set({ allergens: ["dairy"] }).where(eq(users.id, ctx.user.id));

    const cart = unwrap(await getCart(ctx));
    expect(cart.items[0].blocked.map((b) => b.code)).toEqual(["ALLERGEN_CONFLICT"]);
    expect(codeOf(await setQuantity(ctx, { dish_id: dairy.id, quantity: 4 }))).toBe(
      "ALLERGEN_CONFLICT",
    );
    expect(codeOf(await setQuantity(ctx, { dish_id: dairy.id, quantity: 1 }))).toBe("OK");
    expect(codeOf(await removeItem(ctx, { dish_id: dairy.id }))).toBe("OK");
  });
});

describe("an allergy for one order outlives the cart (P36)", () => {
  /** R007, Bengaluru: a dairy custard, and a chikki with peanut but no dairy. */
  const CUSTARD = "D0153";
  const CHIKKI = "D0156";

  async function avoidingDairy() {
    const ctx = await shopper({ allergens: [] });
    unwrap(await addItem(ctx, { dish_id: DOSA }));
    unwrap(await setOrderAllergens(ctx, { add: ["dairy"], lift: [] }));
    return ctx;
  }
  const avoided = async (ctx: Awaited<ReturnType<typeof shopper>>) =>
    unwrap(await getCart(ctx)).order_allergens;

  it.each<[string, (ctx: Awaited<ReturnType<typeof shopper>>) => Promise<unknown>]>([
    ["the cart is cleared", (ctx) => clearCart(ctx)],
    ["the last dish is removed", (ctx) => removeItem(ctx, { dish_id: DOSA })],
    [
      "another restaurant replaces it",
      (ctx) => addItem(ctx, { dish_id: CHIKKI }, { replaceCart: true }),
    ],
  ])("stays when %s, and blocks the new restaurant's dairy", async (_, change) => {
    const ctx = await avoidingDairy();
    await change(ctx);
    expect(await avoided(ctx)).toEqual(["dairy"]);
    const refused = await addItem(ctx, { dish_id: CUSTARD }, { replaceCart: true });
    expect(codeOf(refused)).toBe("ALLERGEN_CONFLICT");
  });

  it("ends when the order is placed", async () => {
    const ctx = await avoidingDairy();
    const { confirmation_id } = unwrap(await previewOrder(ctx));
    unwrap(await placeOrder(ctx, { confirmation_id }));
    expect(await avoided(ctx)).toBeUndefined();
  });
});

describe("isolation and profile gate", () => {
  it("keeps each user's cart to themselves", async () => {
    const a = await shopper();
    const b = await shopper();
    unwrap(await addItem(a, { dish_id: DOSA }));

    expect(unwrap(await getCart(b)).items).toEqual([]);
    expect(codeOf(await removeItem(b, { dish_id: DOSA }))).toBe("NOT_IN_CART");
    unwrap(await clearCart(b));
    expect(unwrap(await getCart(a))).toMatchObject({ total: 343, version: 2 });
  });

  it("needs a completed profile", async () => {
    const ctx = await shopper({ profileCompleted: false });
    for (const result of [
      await getCart(ctx),
      await addItem(ctx, { dish_id: DOSA }),
      await clearCart(ctx),
    ]) {
      expect(codeOf(result)).toBe("PROFILE_INCOMPLETE");
    }
  });
});

describe("quantity limits (DEF-21)", () => {
  const DOSA = "D0001";
  const shopper = async () => contextFor(db, await createUser(db));

  it.each([
    [0, "INVALID_INPUT"],
    [-1, "INVALID_INPUT"],
    [1.5, "INVALID_INPUT"],
    [50, "OK"],
    [51, "QUANTITY_LIMIT"],
  ])("adding %s of a dish answers %s", async (quantity, code) => {
    expect(codeOf(await addItem(await shopper(), { dish_id: DOSA, quantity }))).toBe(code);
  });

  it.each([
    [0, "OK"],
    [-1, "INVALID_INPUT"],
    [1.5, "INVALID_INPUT"],
    [50, "OK"],
    [51, "QUANTITY_LIMIT"],
  ])("setting a quantity of %s answers %s", async (quantity, code) => {
    const ctx = await shopper();
    unwrap(await addItem(ctx, { dish_id: DOSA }));
    expect(codeOf(await setQuantity(ctx, { dish_id: DOSA, quantity }))).toBe(code);
  });
});

describe("grammar recorded as an allergy before TW-02 was fixed", () => {
  /** A shopper whose stored words for this order are these. */
  async function stored(words: string[]) {
    const ctx = await shopper({ allergens: [] });
    // Recording a word always makes the cart row too.
    await db.insert(carts).values({ userId: ctx.user.id });
    await db
      .insert(genieState)
      .values({ userId: ctx.user.id, chatId: "c", turnId: "t", orderAllergens: words });
    return ctx;
  }
  const row = async (userId: string) => {
    const [state] = await db.select().from(genieState).where(eq(genieState.userId, userId));
    return state.orderAllergens;
  };

  it("no longer blocks an add, a menu, a preview or an order", async () => {
    const ctx = await stored(["aur"]);
    const cart = unwrap(await addItem(ctx, { dish_id: DOSA }));
    expect(cart.unchecked_allergens).toEqual([]);
    expect(cart.order_allergens).toBeUndefined();
    expect(unwrap(await getMenu(ctx, { restaurant_id: "R001" })).unchecked_allergens).toEqual([]);
    const { confirmation_id } = unwrap(await previewOrder(ctx));
    unwrap(await placeOrder(ctx, { confirmation_id }));
  });

  it("keeps a real unknown allergen beside it, which still fails closed", async () => {
    const ctx = await stored(["aur", "sesame"]);
    expect(unwrap(await getCart(ctx)).order_allergens).toEqual(["sesame"]);
    expect(codeOf(await addItem(ctx, { dish_id: DOSA }))).toBe("UNCHECKED_ALLERGENS");

    unwrap(await addItem(ctx, { dish_id: DOSA, accept_unchecked_allergens: true }));
    expect(codeOf(await previewOrder(ctx))).toBe("UNCHECKED_ALLERGENS");
    const preview = unwrap(await previewOrder(ctx, { accept_unchecked_allergens: true }));
    expect(preview.unchecked_allergens).toEqual(["sesame"]);
    unwrap(await placeOrder(ctx, { confirmation_id: preview.confirmation_id }));
  });

  it("is cleared from the row at the next change, which voids the old preview", async () => {
    const ctx = await stored(["aur", "sesame"]);
    unwrap(await addItem(ctx, { dish_id: DOSA, accept_unchecked_allergens: true }));
    const { confirmation_id } = unwrap(
      await previewOrder(ctx, { accept_unchecked_allergens: true }),
    );
    unwrap(await setOrderAllergens(ctx, { add: ["kiwi"], lift: [] }));
    expect(await row(ctx.user.id)).toEqual(["sesame", "kiwi"]);
    expect(codeOf(await placeOrder(ctx, { confirmation_id }))).toBe("CART_CHANGED");
  });
});
