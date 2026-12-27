// The one safety check. Search, menu, cart, preview and order all decide through this file.
import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { dishes, restaurants, users } from "../db/schema";
import { isKnownAllergen, normalizeAllergens } from "./allergens";
import { canonicalCity, type City } from "./cities";
import { withinOpeningHours, type Settings } from "./delivery";
import { ok, refuse, type Diet, type Refusal, type Result } from "./types";

/** The only restaurant fields the engine reads. The description is never selected (P5). */
export const restaurantColumns = {
  id: restaurants.id,
  name: restaurants.name,
  city: restaurants.city,
  cuisine: restaurants.cuisine,
  lat: restaurants.lat,
  lng: restaurants.lng,
  rating: restaurants.rating,
  openHours: restaurants.openHours,
  isOpen: restaurants.isOpen,
  priceBand: restaurants.priceBand,
};

export type Restaurant = Pick<typeof restaurants.$inferSelect, keyof typeof restaurantColumns>;
export type Dish = typeof dishes.$inferSelect;

export async function findRestaurant(db: Db, id: string): Promise<Restaurant | null> {
  const [row] = await db.select(restaurantColumns).from(restaurants).where(eq(restaurants.id, id));
  return row ?? null;
}

export interface Profile {
  diet: Diet;
  city: City;
  allergens: string[];
  budget: number | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
}

export async function loadProfile(db: Db, userId: string): Promise<Result<Profile>> {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  const city = user?.city ? canonicalCity(user.city) : null;
  if (!user?.profileCompleted || !user.diet || !city) {
    return refuse("PROFILE_INCOMPLETE", "Complete your profile (diet, allergens, city) first.");
  }
  const { diet, allergens, budget, address, lat, lng } = user;
  return ok({ diet, city, allergens, budget, address, lat, lng });
}

export interface Rules {
  city: City;
  /** A dish must suit all of these: the profile's diet, plus any stricter one asked for. */
  diets: Diet[];
  /** Allergens the catalog can be checked against. */
  allergens: string[];
  /** Words we have no dish data for (P24). */
  unchecked: string[];
}

/** A request can only add to the profile's restrictions, never remove one. */
export function buildRules(
  profile: Profile,
  request: { diet?: Diet; exclude_allergens?: string[] } = {},
): Rules {
  const words = normalizeAllergens([...profile.allergens, ...(request.exclude_allergens ?? [])]);
  const diets = [profile.diet];
  // "nonveg" restricts nothing, and repeating the profile's diet adds nothing.
  if (request.diet && request.diet !== "nonveg" && request.diet !== profile.diet) {
    diets.push(request.diet);
  }
  return {
    city: profile.city,
    diets,
    allergens: words.filter((word) => isKnownAllergen(word)),
    unchecked: words.filter((word) => !isKnownAllergen(word)),
  };
}

export function dietAllows(diet: Diet, dish: Pick<Dish, "vegType" | "jainFriendly">): boolean {
  switch (diet) {
    case "jain":
      return dish.jainFriendly;
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType !== "nonveg";
    case "nonveg":
      return true;
  }
}

export function dishAllergens(dish: Pick<Dish, "name" | "allergens">): string[] {
  // No dish is tagged fish, so Fish Fry is matched by name (P22).
  return /^fish fry\b/i.test(dish.name) ? [...dish.allergens, "fish"] : dish.allergens;
}

export const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Whether the dish name contains the word or phrase, give or take a plural "s". */
function nameMentions(name: string, word: string): boolean {
  const haystack = ` ${wordsOf(name).join(" ")} `;
  const needle = wordsOf(word).join(" ");
  if (!needle) return false;
  return [needle, `${needle}s`, needle.replace(/s$/, "")].some(
    (form) => form !== "" && haystack.includes(` ${form} `),
  );
}

export interface Block {
  code:
    | "OTHER_CITY"
    | "RESTAURANT_CLOSED"
    | "OUTSIDE_OPENING_HOURS"
    | "DIET_CONFLICT"
    | "ALLERGEN_CONFLICT";
  reason: string;
}

/** Why nothing can be ordered from this restaurant right now. Empty means it can. */
export function restaurantBlocks(
  rules: Rules,
  restaurant: Restaurant,
  now: Date,
  settings: Settings,
): Block[] {
  const blocks: Block[] = [];
  if (restaurant.city !== rules.city) {
    blocks.push({
      code: "OTHER_CITY",
      reason:
        `${restaurant.name} is in ${restaurant.city} and does not deliver to ${rules.city}. ` +
        "To order from it, change your city and delivery address in your profile.",
    });
  }
  if (!restaurant.isOpen) {
    blocks.push({ code: "RESTAURANT_CLOSED", reason: `${restaurant.name} is closed.` });
  }
  if (settings.enforceOpeningHours && !withinOpeningHours(restaurant.openHours, now)) {
    blocks.push({
      code: "OUTSIDE_OPENING_HOURS",
      reason: `${restaurant.name} is open ${restaurant.openHours} India time.`,
    });
  }
  return blocks;
}

/** Why this dish is not for this user. Empty means it is fine. */
export function dishBlocks(rules: Rules, dish: Dish): Block[] {
  const blocks: Block[] = [];
  const diet = rules.diets.find((wanted) => !dietAllows(wanted, dish));
  if (diet) {
    blocks.push({ code: "DIET_CONFLICT", reason: `Not suitable for a ${diet} diet.` });
  }
  const tags = dishAllergens(dish);
  const hits = [
    ...rules.allergens.filter((allergen) => tags.includes(allergen)),
    ...rules.unchecked.filter((word) => nameMentions(dish.name, word)),
  ];
  if (hits.length > 0) {
    blocks.push({ code: "ALLERGEN_CONFLICT", reason: `Contains ${hits.join(", ")}.` });
  }
  return blocks;
}

export function refuseBlocks(blocks: Block[], details?: Record<string, unknown>): Refusal {
  return refuse(blocks[0].code, blocks.map((block) => block.reason).join(" "), details);
}

export function refuseUnchecked(words: string[]): Refusal {
  return refuse(
    "UNCHECKED_ALLERGENS",
    `Twiggy has no allergen data on: ${words.join(", ")}. Ask the user. ` +
      "To go ahead anyway, set accept_unchecked_allergens.",
    { unchecked_allergens: words },
  );
}
