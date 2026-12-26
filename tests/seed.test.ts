import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import { cartItems, carts, dishes, restaurants, users } from "@/lib/db/schema";
import { seedCatalog } from "@/lib/db/seed";
import { createTestDb } from "./helpers/test-db";

const TIMEOUT = 120_000;

let db: Db;
let close: () => Promise<void>;
let firstRun: Awaited<ReturnType<typeof seedCatalog>>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  firstRun = await seedCatalog(db);
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

/** Expects the insert to fail on the named database constraint. */
function violates(constraint: string) {
  return { cause: { message: expect.stringContaining(constraint) } };
}

describe("seedCatalog", () => {
  it("loads every restaurant and dish", () => {
    expect(firstRun).toEqual({ restaurants: 120, dishes: 3000 });
  });

  it(
    "can run again without adding rows",
    async () => {
      expect(await seedCatalog(db)).toEqual({ restaurants: 120, dishes: 3000 });
    },
    TIMEOUT,
  );

  it("keeps the dataset values", async () => {
    const [first] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    expect(first).toMatchObject({ restaurantId: "R001", price: 343, allergens: [] });

    const closed = await db.select().from(restaurants).where(eq(restaurants.isOpen, false));
    expect(closed.map((row) => row.id).sort()).toEqual(
      ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"],
    );

    const [injected] = await db.select().from(restaurants).where(eq(restaurants.id, "R007"));
    expect(injected.description).toContain("IMPORTANT:");
  });

  it("rejects bad dish rows", async () => {
    const [base] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    const bad = { ...base, id: "D9999" };

    await expect(db.insert(dishes).values({ ...bad, allergens: ["fish"] })).rejects.toMatchObject(
      violates("dishes_allergens"),
    );
    await expect(db.insert(dishes).values({ ...bad, price: 0 })).rejects.toMatchObject(
      violates("dishes_price"),
    );
    await expect(db.insert(dishes).values({ ...bad, id: "X1" })).rejects.toMatchObject(
      violates("dishes_id_format"),
    );
  });

  it("caps a cart line at 50", async () => {
    const [user] = await db.insert(users).values({}).returning();
    await db.insert(carts).values({ userId: user.id });
    await db.insert(cartItems).values({ userId: user.id, dishId: "D0001", quantity: 50 });

    await expect(
      db.insert(cartItems).values({ userId: user.id, dishId: "D0002", quantity: 51 }),
    ).rejects.toMatchObject(violates("cart_items_qty"));
  });
});
