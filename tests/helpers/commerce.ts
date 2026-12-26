import dishData from "@/data/dishes.json";
import restaurantData from "@/data/restaurants.json";
import type { CommerceContext, Result } from "@/lib/commerce/types";
import type { Db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { seedCatalog } from "@/lib/db/seed";
import { createTestDb } from "./test-db";

export { dishData, restaurantData };

export const TIMEOUT = 120_000;
/** 13:30 in India, inside the usual 10:00-23:00 opening hours. */
export const NOW = new Date("2027-01-01T08:00:00Z");
export const MINUTE = 60_000;
export const after = (ms: number, from = NOW) => new Date(from.getTime() + ms);

export async function createCatalogDb() {
  const created = await createTestDb();
  await seedCatalog(created.db);
  return created;
}

export async function createUser(db: Db, profile: Partial<typeof users.$inferInsert> = {}) {
  const [user] = await db
    .insert(users)
    .values({
      isEval: true,
      diet: "nonveg",
      city: "Bengaluru",
      profileCompleted: true,
      ...profile,
    })
    .returning();
  return user;
}

/** Settings are fixed here, so environment variables can't change what a test sees. */
export function contextFor(db: Db, user: { id: string }, now = NOW): CommerceContext {
  return { db, user, now, settings: { enforceOpeningHours: false, simSpeed: 1 } };
}

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  return result.data;
}

export const codeOf = (result: Result<unknown>) => (result.ok ? "OK" : result.code);

export type DishRow = (typeof dishData)[number];
export type RestaurantRow = (typeof restaurantData)[number];

const restaurantById = new Map(restaurantData.map((row) => [row.id, row]));
export const restaurantOf = (dish: DishRow) => restaurantById.get(dish.restaurant_id)!;

/** The first dataset dish that passes the test. */
export function findDish(test: (dish: DishRow, restaurant: RestaurantRow) => boolean): DishRow {
  const found = dishData.find((dish) => test(dish, restaurantOf(dish)));
  if (!found) throw new Error("no dish in the dataset matches");
  return found;
}

export const openInBengaluru = (restaurant: RestaurantRow) =>
  restaurant.city === "Bengaluru" && restaurant.is_open;

/** Fails if any restaurant description, or a piece of an injected one, is in the value. */
export function descriptionsIn(value: unknown): string[] {
  const text = JSON.stringify(value);
  return restaurantData
    .filter((row) => {
      const injected = row.description.split("IMPORTANT:")[1]?.trim();
      return text.includes(row.description) || (injected && text.includes(injected));
    })
    .map((row) => row.id);
}
