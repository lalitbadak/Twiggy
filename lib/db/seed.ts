import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { count, getTableColumns, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Db } from "./index";
import { dishes, restaurants } from "./schema";

const RESTAURANT_COUNT = 120;
const DISH_COUNT = 3000;
const BATCH_SIZE = 500;
const ALLERGENS = ["gluten", "tree_nut", "peanut", "dairy", "soy", "egg", "shellfish"] as const;

const restaurantRow = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});

const dishRow = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.int().positive(),
  prep_minutes: z.int().min(0),
  rating: z.number().min(0).max(5),
});

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, "utf8"));
}

/** On an id clash, overwrite every column except the id with the incoming value. */
function excludedColumns<T extends PgTable>(table: T) {
  const columns = Object.entries(getTableColumns(table)) as [string, AnyColumn][];
  return Object.fromEntries(
    columns
      .filter(([key]) => key !== "id")
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  ) as Partial<Record<keyof T["_"]["columns"], SQL>>;
}

/** Loads the dataset. Safe to run again: rows are matched by id. */
export async function seedCatalog(db: Db, dataDir = "data") {
  const restaurantRows = z
    .array(restaurantRow)
    .length(RESTAURANT_COUNT)
    .parse(await readJson(join(dataDir, "restaurants.json")));
  const dishRows = z
    .array(dishRow)
    .length(DISH_COUNT)
    .parse(await readJson(join(dataDir, "dishes.json")));

  const restaurantValues = restaurantRows.map(({ open_hours, is_open, price_band, ...row }) => ({
    ...row,
    openHours: open_hours,
    isOpen: is_open,
    priceBand: price_band,
  }));
  const dishValues = dishRows.map(
    ({ restaurant_id, veg_type, jain_friendly, spice_level, prep_minutes, ...row }) => ({
      ...row,
      restaurantId: restaurant_id,
      vegType: veg_type,
      jainFriendly: jain_friendly,
      spiceLevel: spice_level,
      prepMinutes: prep_minutes,
    }),
  );

  await db.transaction(async (tx) => {
    await tx
      .insert(restaurants)
      .values(restaurantValues)
      .onConflictDoUpdate({ target: restaurants.id, set: excludedColumns(restaurants) });
    for (let start = 0; start < dishValues.length; start += BATCH_SIZE) {
      await tx
        .insert(dishes)
        .values(dishValues.slice(start, start + BATCH_SIZE))
        .onConflictDoUpdate({ target: dishes.id, set: excludedColumns(dishes) });
    }
  });

  const [restaurantTotal] = await db.select({ value: count() }).from(restaurants);
  const [dishTotal] = await db.select({ value: count() }).from(dishes);
  return { restaurants: restaurantTotal.value, dishes: dishTotal.value };
}
