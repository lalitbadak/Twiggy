import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { dishes, restaurants } from "../db/schema";
import { orderAllergens } from "./cart";
import { canonicalCity, type City } from "./cities";
import { deliveryPoint, resolveSettings, travelMinutes } from "./delivery";
import {
  buildRules,
  dishAllergens,
  dishBlocks,
  findRestaurant,
  loadProfile,
  restaurantBlocks,
  restaurantColumns,
  wordsOf,
  type Block,
  type Dish,
  type Restaurant,
} from "./safety";
import {
  menuInput,
  ok,
  parseInput,
  refuse,
  searchInput,
  type CommerceContext,
  type MenuInput,
  type Result,
  type SearchInput,
} from "./types";

const DISHES_PER_RESTAURANT = 5;

export function dishView(dish: Dish, travel: number | null) {
  return {
    dish_id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    price: dish.price,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dishAllergens(dish),
    rating: dish.rating,
    prep_minutes: dish.prepMinutes,
    eta_minutes: travel === null ? null : dish.prepMinutes + travel,
  };
}

export type DishView = ReturnType<typeof dishView>;

export function restaurantView(restaurant: Restaurant, blocks: Block[]) {
  return {
    restaurant_id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    price_band: restaurant.priceBand,
    open_hours: restaurant.openHours,
    is_open: restaurant.isOpen,
    orderable: blocks.length === 0,
    unavailable: blocks,
  };
}

export type RestaurantView = ReturnType<typeof restaurantView>;

export type SearchFilter =
  | "cuisine"
  | "query"
  | "open"
  | "min_rating"
  | "diet"
  | "allergens"
  | "spice"
  | "max_price"
  | "max_eta_minutes";

export interface SearchData {
  city: City;
  total_restaurants: number;
  restaurants: (RestaurantView & {
    eta_minutes: number;
    matching_dishes: number;
    dishes: DishView[];
  })[];
  /** Set when nothing matched: the filter that removed the last candidate. */
  no_match: { filter: SearchFilter; message: string } | null;
  unchecked_allergens: string[];
}

interface Candidate {
  restaurant: Restaurant;
  travel: number;
  dishes: Dish[];
}

/** Every word asked for appears whole in the text, give or take a plural "s". */
function containsWords(text: string, wanted: string): boolean {
  const have = new Set(wordsOf(text));
  const words = wordsOf(wanted);
  return (
    words.length > 0 &&
    words.every(
      (word) =>
        have.has(word) || have.has(`${word}s`) || (word.endsWith("s") && have.has(word.slice(0, -1))),
    )
  );
}

/** Exactly that dish and variant, not only a name that holds the words. */
const isNamed = (name: string, wanted: string) =>
  containsWords(name, wanted) && wordsOf(name).length === wordsOf(wanted).length;

/** Words that join a dish to a restaurant: "custard from X", "X se custard". */
const JOINERS = new Set(["from", "at", "in", "se", "mein", "ka", "ke", "ki"]);

/** The query's other words, if it says the restaurant's whole name. Null if it doesn't. */
function besideName(name: string, query: string): string | null {
  const wanted = wordsOf(query);
  const named = wordsOf(name);
  const at = wanted.findIndex((_, i) => named.every((word, j) => wanted[i + j] === word));
  if (at < 0) return null;
  const rest = [...wanted.slice(0, at), ...wanted.slice(at + named.length)];
  return rest.filter((word) => !JOINERS.has(word)).join(" ");
}

/** More matches than this and the words name a kind of place, not one restaurant. */
const MOST_NAMED = 3;

/**
 * Where the restaurant asked for is, when the user's own city has none by that name. It only
 * says so: ordering stays in the profile's city.
 */
async function namedElsewhere(db: Db, query: string, city: City): Promise<string | null> {
  const all = await db
    .select({ name: restaurants.name, city: restaurants.city })
    .from(restaurants)
    .orderBy(restaurants.id);
  const named = all.filter((restaurant) => containsWords(restaurant.name, query));
  if (named.length === 0 || named.length > MOST_NAMED) return null;
  if (named.some((restaurant) => restaurant.city === city)) return null;
  const places = named.map((r) => `${r.name} is in ${r.city}`).join(" and ");
  return (
    `${places}, but your profile city is ${city}. To order from there, change your city ` +
    "and delivery address in your profile."
  );
}

export async function searchRestaurants(
  ctx: CommerceContext,
  input: SearchInput = {},
): Promise<Result<SearchData>> {
  const parsed = parseInput(searchInput, input);
  if (!parsed.ok) return parsed;
  const loaded = await loadProfile(ctx.db, ctx.user.id);
  if (!loaded.ok) return loaded;

  const filters = parsed.data;
  const profile = loaded.data;
  if (filters.city && canonicalCity(filters.city) !== profile.city) {
    const rule = `You can only order from restaurants in ${profile.city}.`;
    const found = filters.query
      ? await namedElsewhere(ctx.db, filters.query, profile.city)
      : null;
    return refuse("OTHER_CITY", found ? `${rule} ${found}` : rule);
  }

  const rules = buildRules(profile, filters);
  const now = ctx.now ?? new Date();
  const settings = resolveSettings(ctx.settings);
  const point = deliveryPoint(profile);

  const rows = await ctx.db
    .select({ restaurant: restaurantColumns, dish: dishes })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(restaurants.city, rules.city));
  const byRestaurant = new Map<string, Candidate>();
  for (const { restaurant, dish } of rows) {
    const candidate = byRestaurant.get(restaurant.id) ?? {
      restaurant,
      travel: travelMinutes(restaurant, point),
      dishes: [],
    };
    candidate.dishes.push(dish);
    byRestaurant.set(restaurant.id, candidate);
  }

  // Filters run one at a time, so an empty result can name the one that emptied it.
  const stages: { filter: SearchFilter; message: string; keep: (c: Candidate) => Dish[] }[] = [];
  const stage = (filter: SearchFilter, message: string, keep: (c: Candidate) => Dish[]) =>
    stages.push({ filter, message, keep });
  const without = (candidate: Candidate, code: Block["code"]) =>
    candidate.dishes.filter((dish) => !dishBlocks(rules, dish).some((b) => b.code === code));

  const { cuisine, query, min_rating, min_spice, max_spice, max_price, max_eta_minutes } = filters;
  if (cuisine) {
    stage("cuisine", `No ${cuisine} restaurant delivers in ${rules.city}.`, (c) =>
      containsWords(c.restaurant.cuisine, cuisine) ? c.dishes : [],
    );
  }
  const oneField = (c: Candidate, wanted: string) =>
    containsWords(c.restaurant.name, wanted)
      ? c.dishes
      : c.dishes.filter((d) => containsWords(`${c.restaurant.cuisine} ${d.name}`, wanted));
  // When no one field holds all the words, they may name a restaurant and a dish on its menu.
  const combined = !!query && ![...byRestaurant.values()].some((c) => oneField(c, query).length);
  /** The words of the query that can name a dish at this restaurant. */
  const dishWords = (c: Candidate) =>
    (combined ? besideName(c.restaurant.name, query) : query) ?? "";
  if (query) {
    stage("query", `Nothing in ${rules.city} matches "${query}".`, (c) => {
      if (!combined) return oneField(c, query);
      const rest = besideName(c.restaurant.name, query);
      if (rest === null) return [];
      return rest ? c.dishes.filter((d) => containsWords(d.name, rest)) : c.dishes;
    });
  }
  if (!filters.include_closed) {
    stage("open", "Every matching restaurant is closed right now.", (c) =>
      restaurantBlocks(rules, c.restaurant, now, settings).length === 0 ? c.dishes : [],
    );
  }
  if (min_rating !== undefined) {
    stage("min_rating", `No matching restaurant is rated ${min_rating} or higher.`, (c) =>
      c.restaurant.rating >= min_rating ? c.dishes : [],
    );
  }
  stage("diet", `No matching dish suits a ${rules.diets.join(" and ")} diet.`, (c) =>
    without(c, "DIET_CONFLICT"),
  );
  stage(
    "allergens",
    `Every matching dish contains ${[...rules.allergens, ...rules.unchecked].join(" or ")}.`,
    (c) => without(c, "ALLERGEN_CONFLICT"),
  );
  if (min_spice !== undefined || max_spice !== undefined) {
    stage("spice", "No matching dish is in that spice range.", (c) =>
      c.dishes.filter(
        (d) => d.spiceLevel >= (min_spice ?? 0) && d.spiceLevel <= (max_spice ?? 5),
      ),
    );
  }
  if (max_price !== undefined) {
    stage("max_price", `No matching dish costs ₹${max_price} or less.`, (c) =>
      c.dishes.filter((d) => d.price <= max_price),
    );
  }
  if (max_eta_minutes !== undefined) {
    stage(
      "max_eta_minutes",
      `No matching dish can arrive within ${max_eta_minutes} minutes.`,
      (c) => c.dishes.filter((d) => d.prepMinutes + c.travel <= max_eta_minutes),
    );
  }

  let candidates = [...byRestaurant.values()];
  let noMatch: SearchData["no_match"] = null;
  for (const { filter, message, keep } of stages) {
    candidates = candidates
      .map((c) => ({ ...c, dishes: keep(c) }))
      .filter((c) => c.dishes.length > 0);
    if (candidates.length === 0) {
      noMatch = { filter, message };
      break;
    }
  }

  if (noMatch?.filter === "query" && query) {
    const found = await namedElsewhere(ctx.db, query, rules.city);
    if (found) noMatch = { ...noMatch, message: `${noMatch.message} ${found}` };
  }

  // The quickest matching dish sets a restaurant's ETA (D3).
  const eta = (c: Candidate) => c.travel + Math.min(...c.dishes.map((d) => d.prepMinutes));
  const restaurantKey = {
    rating: (c: Candidate) => -c.restaurant.rating,
    eta,
    price: (c: Candidate) => Math.min(...c.dishes.map((d) => d.price)),
  }[filters.sort];
  const dishKey = {
    rating: (d: Dish) => -d.rating,
    eta: (d: Dish) => d.prepMinutes,
    price: (d: Dish) => d.price,
  }[filters.sort];
  candidates.sort(
    (a, b) =>
      restaurantKey(a) - restaurantKey(b) ||
      eta(a) - eta(b) ||
      a.restaurant.id.localeCompare(b.restaurant.id),
  );

  return ok({
    city: rules.city,
    total_restaurants: candidates.length,
    restaurants: candidates.slice(0, filters.limit).map((c) => ({
      ...restaurantView(c.restaurant, restaurantBlocks(rules, c.restaurant, now, settings)),
      eta_minutes: eta(c),
      matching_dishes: c.dishes.length,
      dishes: [...c.dishes]
        .sort(
          (a, b) =>
            // A dish asked for by its exact name is never cut off by the cap.
            Number(isNamed(b.name, dishWords(c))) - Number(isNamed(a.name, dishWords(c))) ||
            dishKey(a) - dishKey(b) ||
            a.price - b.price ||
            a.id.localeCompare(b.id),
        )
        .slice(0, DISHES_PER_RESTAURANT)
        .map((dish) => dishView(dish, c.travel)),
    })),
    no_match: noMatch,
    unchecked_allergens: rules.unchecked,
  });
}

export interface MenuData {
  restaurant: RestaurantView;
  items: DishView[];
  blocked: (DishView & { reasons: Block[] })[];
  unchecked_allergens: string[];
}

/** Any restaurant's menu can be read (D7). Ordering from it is checked separately. */
export async function getMenu(ctx: CommerceContext, input: MenuInput): Promise<Result<MenuData>> {
  const parsed = parseInput(menuInput, input);
  if (!parsed.ok) return parsed;
  const loaded = await loadProfile(ctx.db, ctx.user.id);
  if (!loaded.ok) return loaded;
  const restaurant = await findRestaurant(ctx.db, parsed.data.restaurant_id);
  if (!restaurant) return refuse("NOT_FOUND", "No such restaurant.");

  const profile = loaded.data;
  // What was named for this order is left out here too, as adding it to the cart would be.
  const avoided = await orderAllergens(ctx.db, ctx.user.id);
  const rules = buildRules(profile, {
    ...parsed.data,
    exclude_allergens: [...(parsed.data.exclude_allergens ?? []), ...avoided],
  });
  const travel =
    restaurant.city === rules.city ? travelMinutes(restaurant, deliveryPoint(profile)) : null;
  const rows = await ctx.db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id))
    .orderBy(dishes.id);

  const items: DishView[] = [];
  const blocked: MenuData["blocked"] = [];
  for (const dish of rows) {
    const reasons = dishBlocks(rules, dish);
    if (reasons.length === 0) items.push(dishView(dish, travel));
    else blocked.push({ ...dishView(dish, travel), reasons });
  }
  const now = ctx.now ?? new Date();
  const blocks = restaurantBlocks(rules, restaurant, now, resolveSettings(ctx.settings));
  return ok({
    restaurant: restaurantView(restaurant, blocks),
    items,
    blocked,
    unchecked_allergens: rules.unchecked,
  });
}
