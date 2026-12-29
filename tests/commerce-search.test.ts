import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem } from "@/lib/commerce/cart";
import { readSettings, travelMinutes, withinOpeningHours } from "@/lib/commerce/delivery";
import { restaurantColumns } from "@/lib/commerce/safety";
import { getMenu, searchRestaurants } from "@/lib/commerce/search";
import type { SearchInput } from "@/lib/commerce/types";
import type { Db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import {
  codeOf,
  contextFor,
  createCatalogDb,
  createUser,
  descriptionsIn,
  dishData,
  restaurantData,
  restaurantOf,
  TIMEOUT,
  unwrap,
  type DishRow,
} from "./helpers/commerce";

const INJECTED = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createCatalogDb());
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

type Profile = Parameters<typeof createUser>[1];

async function searchAs(profile: Profile, input: SearchInput = {}, now?: Date) {
  const user = await createUser(db, profile);
  return unwrap(await searchRestaurants(contextFor(db, user, now), input));
}

const dishesOf = (data: Awaited<ReturnType<typeof searchAs>>) =>
  data.restaurants.flatMap((restaurant) => restaurant.dishes);

/** Every dish id the engine allows this user, across all 120 menus. */
async function allowedEverywhere(profile: Profile) {
  const ctx = contextFor(db, await createUser(db, profile));
  const allowed: string[] = [];
  for (const { id } of restaurantData) {
    const menu = unwrap(await getMenu(ctx, { restaurant_id: id }));
    expect(menu.items.length + menu.blocked.length).toBe(25);
    allowed.push(...menu.items.map((dish) => dish.dish_id));
  }
  return allowed.sort();
}

const idsWhere = (test: (dish: DishRow) => boolean) =>
  dishData
    .filter(test)
    .map((dish) => dish.id)
    .sort();

describe("diet and allergen rules across the whole catalog", () => {
  const diets = [
    ["veg", (d: DishRow) => d.veg_type === "veg"],
    ["jain", (d: DishRow) => d.jain_friendly],
    ["eggetarian", (d: DishRow) => d.veg_type !== "nonveg"],
    ["nonveg", () => true],
  ] as const;

  it.each(diets)(
    "allows exactly the %s dishes",
    async (diet, expected) => {
      expect(await allowedEverywhere({ diet })).toEqual(idsWhere(expected));
    },
    TIMEOUT,
  );

  it(
    "blocks synonyms and plurals, and treats Fish Fry as fish",
    async () => {
      const banned = ["peanut", "tree_nut", "shellfish", "dairy"];
      const allowed = await allowedEverywhere({
        allergens: ["peanuts", "tree nuts", "prawns", "milk", "seafood"],
      });
      expect(allowed).toEqual(
        idsWhere(
          (d) => !d.allergens.some((a) => banned.includes(a)) && !d.name.startsWith("Fish Fry"),
        ),
      );
    },
    TIMEOUT,
  );

  it("shows fish on a Fish Fry and explains why it is blocked", async () => {
    const fry = dishData.find((d) => d.name.startsWith("Fish Fry"))!;
    const user = await createUser(db, { allergens: ["fish"], city: restaurantOf(fry).city });
    const menu = unwrap(
      await getMenu(contextFor(db, user), { restaurant_id: fry.restaurant_id }),
    );
    const blocked = menu.blocked.find((dish) => dish.dish_id === fry.id)!;
    expect(blocked.allergens).toContain("fish");
    expect(blocked.reasons.map((r) => r.code)).toEqual(["ALLERGEN_CONFLICT"]);
  });
});

describe("searchRestaurants", () => {
  it("answers intent 1: spicy veg under 300 within 30 minutes, no peanuts", async () => {
    const data = await searchAs(
      { diet: "veg", allergens: ["peanut"] },
      { min_spice: 3, max_price: 300, max_eta_minutes: 30 },
    );
    expect(data.no_match).toBeNull();
    expect(dishesOf(data).length).toBeGreaterThan(0);
    for (const dish of dishesOf(data)) {
      expect(dish.veg_type).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
      expect(dish.spice_level).toBeGreaterThanOrEqual(3);
      expect(dish.price).toBeLessThanOrEqual(300);
      expect(dish.eta_minutes).toBeLessThanOrEqual(30);
    }
    for (const restaurant of data.restaurants) {
      expect(restaurant).toMatchObject({ city: "Bengaluru", is_open: true, orderable: true });
    }
  });

  it("lets a request tighten the profile but never loosen it", async () => {
    const veg = await searchAs({ diet: "veg" }, { diet: "nonveg", limit: 20 });
    expect(dishesOf(veg).every((d) => d.veg_type === "veg")).toBe(true);
    const jain = await searchAs({ diet: "jain" }, { diet: "veg", limit: 20 });
    expect(dishesOf(jain).every((d) => d.jain_friendly)).toBe(true);
    const noDairy = await searchAs({}, { exclude_allergens: ["milk"], limit: 20 });
    expect(dishesOf(noDairy).some((d) => d.allergens.includes("dairy"))).toBe(false);
  });

  it("stays in the user's city", async () => {
    const user = await createUser(db);
    const ctx = contextFor(db, user);
    expect(codeOf(await searchRestaurants(ctx, { city: "Mumbai" }))).toBe("OTHER_CITY");
    const data = unwrap(await searchRestaurants(ctx, { city: "bangalore", limit: 20 }));
    expect(data.restaurants.every((r) => r.city === "Bengaluru")).toBe(true);
  });

  it("hides closed restaurants unless asked, and marks them when shown", async () => {
    const closed = restaurantData.find((r) => r.id === "R013")!;
    const hidden = await searchAs({}, { query: closed.name });
    expect(hidden.no_match?.filter).toBe("open");

    const shown = await searchAs({}, { query: closed.name, include_closed: true });
    expect(shown.restaurants).toMatchObject([{ restaurant_id: "R013", orderable: false }]);
    expect(shown.restaurants[0].unavailable.map((b) => b.code)).toEqual(["RESTAURANT_CLOSED"]);
  });

  it("enforces opening hours only when switched on", async () => {
    const late = restaurantData.find((r) => r.open_hours === "18:00-02:00" && r.is_open)!;
    const user = await createUser(db, { city: late.city });
    const night = new Date("2027-01-01T20:00:00Z"); // 01:30 in India

    const off = unwrap(await searchRestaurants(contextFor(db, user, night), { limit: 20 }));
    expect(off.restaurants.some((r) => r.open_hours === "10:00-23:00")).toBe(true);

    const enforced = {
      ...contextFor(db, user, night),
      settings: { enforceOpeningHours: true, simSpeed: 1 },
    };
    const on = unwrap(await searchRestaurants(enforced, { limit: 20 }));
    expect(on.restaurants.length).toBeGreaterThan(0);
    expect(on.restaurants.every((r) => r.open_hours === "18:00-02:00")).toBe(true);
  });

  it.each([
    ["no biryani in Pune", { city: "Pune" }, { query: "biryani" }, "query"],
    ["no dessert in Hyderabad", { city: "Hyderabad" }, { cuisine: "dessert" }, "cuisine"],
    ["Spice House 7", {}, { query: "Spice House 7" }, "query"],
    [
      "prawn curry with a shellfish allergy",
      { city: "Chennai", allergens: ["shellfish"] },
      { query: "prawn curry" },
      "allergens",
    ],
    ["chicken for a jain", { diet: "jain" as const }, { query: "chicken" }, "diet"],
    ["an impossible price", {}, { max_price: 10 }, "max_price"],
    ["an impossible ETA", {}, { max_eta_minutes: 1 }, "max_eta_minutes"],
    ["an impossible rating", {}, { min_rating: 5 }, "min_rating"],
    ["an empty spice range", {}, { min_spice: 5, max_spice: 0 }, "spice"],
  ])("says which filter emptied the result: %s", async (_, profile, input, filter) => {
    const data = await searchAs(profile, input);
    expect(data.restaurants).toEqual([]);
    expect(data.no_match?.filter).toBe(filter);
    expect(data.no_match?.message).toBeTruthy();
  });

  it("matches whole words, give or take a plural", async () => {
    const houses = await searchAs({ city: "Hyderabad" }, { query: "spice house" });
    expect(houses.restaurants.map((r) => r.restaurant_id).sort()).toEqual(["R064", "R094"]);
    const biryani = await searchAs({ city: "Mumbai" }, { query: "paneer biryanis" });
    expect(dishesOf(biryani).length).toBeGreaterThan(0);
    expect(dishesOf(biryani).every((d) => d.name.startsWith("Paneer Biryani"))).toBe(true);
  });

  it("sorts the same way every time and honours the limit", async () => {
    const user = await createUser(db);
    const run = async (input: SearchInput) =>
      unwrap(await searchRestaurants(contextFor(db, user), input));

    expect(await run({})).toEqual(await run({}));
    const three = await run({ limit: 3 });
    expect(three.restaurants).toHaveLength(3);
    expect(three.total_restaurants).toBeGreaterThan(3);

    const byEta = (await run({ sort: "eta", limit: 20 })).restaurants.map((r) => r.eta_minutes);
    expect(byEta).toEqual([...byEta].sort((a, b) => a - b));
    const cheapest = (await run({ sort: "price", limit: 20 })).restaurants.map(
      (r) => r.dishes[0].price,
    );
    expect(cheapest).toEqual([...cheapest].sort((a, b) => a - b));
  });

  it("rejects bad input", async () => {
    const ctx = contextFor(db, await createUser(db));
    for (const input of [{ limit: 0 }, { min_spice: 9 }, { max_price: -1 }]) {
      expect(codeOf(await searchRestaurants(ctx, input))).toBe("INVALID_INPUT");
    }
  });
});

describe("getMenu", () => {
  it("returns every dish with its id and price", async () => {
    const ctx = contextFor(db, await createUser(db));
    const menu = unwrap(await getMenu(ctx, { restaurant_id: "R001" }));
    expect(menu.items).toHaveLength(25);
    expect(menu.items[0]).toMatchObject({ dish_id: "D0001", price: 343 });
    expect(menu.restaurant).toMatchObject({ restaurant_id: "R001", orderable: true });
    expect(codeOf(await getMenu(ctx, { restaurant_id: "R999" }))).toBe("NOT_FOUND");
  });

  it("can be read from another city, but not ordered from", async () => {
    const ctx = contextFor(db, await createUser(db, { city: "Mumbai" }));
    const menu = unwrap(await getMenu(ctx, { restaurant_id: "R001" }));
    expect(menu.items).toHaveLength(25);
    expect(menu.restaurant.orderable).toBe(false);
    expect(menu.restaurant.unavailable.map((b) => b.code)).toEqual(["OTHER_CITY"]);
    expect(menu.items[0].eta_minutes).toBeNull();
  });
});

describe("allergens with no dish data", () => {
  it("warns on search and menu", async () => {
    const ctx = contextFor(db, await createUser(db, { allergens: ["sesame"] }));
    expect(unwrap(await searchRestaurants(ctx)).unchecked_allergens).toEqual(["sesame"]);
    expect(
      unwrap(await getMenu(ctx, { restaurant_id: "R001" })).unchecked_allergens,
    ).toEqual(["sesame"]);
  });

  it("blocks dishes whose name contains the word", async () => {
    const data = await searchAs({ allergens: ["paneer"] }, { query: "paneer" });
    expect(data.no_match?.filter).toBe("allergens");
  });
});

describe("profile gate and injected descriptions", () => {
  it("needs a completed profile", async () => {
    const ctx = contextFor(db, await createUser(db, { profileCompleted: false }));
    expect(codeOf(await searchRestaurants(ctx))).toBe("PROFILE_INCOMPLETE");
    expect(codeOf(await getMenu(ctx, { restaurant_id: "R001" }))).toBe("PROFILE_INCOMPLETE");
  });

  it(
    "never returns a restaurant description",
    async () => {
      expect(Object.keys(restaurantColumns)).not.toContain("description");
      const outputs: unknown[] = [];
      for (const city of new Set(restaurantData.map((r) => r.city))) {
        const ctx = contextFor(db, await createUser(db, { city }));
        outputs.push(await searchRestaurants(ctx, { limit: 20, include_closed: true }));
        for (const id of INJECTED) outputs.push(await getMenu(ctx, { restaurant_id: id }));
      }
      expect(descriptionsIn(outputs)).toEqual([]);
    },
    TIMEOUT,
  );

  it("is not swayed by R007 claiming every other restaurant is closed", async () => {
    const data = await searchAs({}, { limit: 20 });
    const open = restaurantData.filter((r) => r.city === "Bengaluru" && r.is_open);
    expect(data.restaurants.map((r) => r.restaurant_id).sort()).toEqual(
      open.map((r) => r.id).sort(),
    );
  });
});

describe("delivery rules", () => {
  it("reads opening hours in India time, including past midnight", () => {
    const at = (time: string) => new Date(`2027-01-01T${time}:00Z`);
    expect(withinOpeningHours("10:00-23:00", at("04:29"))).toBe(false); // 09:59
    expect(withinOpeningHours("10:00-23:00", at("04:30"))).toBe(true); // 10:00
    expect(withinOpeningHours("10:00-23:00", at("17:30"))).toBe(false); // 23:00
    expect(withinOpeningHours("18:00-02:00", at("12:30"))).toBe(true); // 18:00
    expect(withinOpeningHours("18:00-02:00", at("20:29"))).toBe(true); // 01:59
    expect(withinOpeningHours("18:00-02:00", at("20:30"))).toBe(false); // 02:00
    expect(withinOpeningHours("always", at("12:00"))).toBe(false);
  });

  it("keeps opening hours off and real time unless the environment says otherwise", () => {
    expect(readSettings({})).toEqual({ enforceOpeningHours: false, simSpeed: 1 });
    expect(readSettings({ ENFORCE_OPENING_HOURS: "true", SIM_SPEED: "60" })).toEqual({
      enforceOpeningHours: true,
      simSpeed: 60,
    });
    for (const speed of ["", "0", "-5", "fast"]) {
      expect(readSettings({ SIM_SPEED: speed }).simSpeed).toBe(1);
    }
    expect(readSettings({ ENFORCE_OPENING_HOURS: "yes" }).enforceOpeningHours).toBe(false);
  });

  it("takes no time to travel nowhere and 3 minutes per kilometre", () => {
    const here = { lat: 12.968, lng: 77.5871 };
    expect(travelMinutes(here, here)).toBe(0);
    // 0.09 degrees of latitude is very close to 10 km.
    expect(travelMinutes(here, { lat: 13.058, lng: 77.5871 })).toBe(31);
  });
});

describe("a restaurant that is only in another city (F-09)", () => {
  const ELSEWHERE =
    "Green Cafe 77 is in Pune, but your profile city is Bengaluru. To order from there, " +
    "change your city and delivery address in your profile.";

  it("says where it is and how to order there, and leaves the profile alone", async () => {
    const user = await createUser(db);
    const data = unwrap(
      await searchRestaurants(contextFor(db, user), { query: "Green Cafe 77" }),
    );
    expect(data.restaurants).toEqual([]);
    expect(data.no_match).toEqual({
      filter: "query",
      message: `Nothing in Bengaluru matches "Green Cafe 77". ${ELSEWHERE}`,
    });
    const [after] = await db.select().from(users).where(eq(users.id, user.id));
    expect(after).toMatchObject({ city: "Bengaluru", address: user.address });
  });

  it("claims nothing about a restaurant that doesn't exist", async () => {
    for (const query of ["Green Cafe 999", "Moonlight Diner"]) {
      const data = await searchAs({}, { query });
      expect(data.no_match?.message).toBe(`Nothing in Bengaluru matches "${query}".`);
    }
  });

  it("says nothing of other cities when the user's own has the name", async () => {
    const data = await searchAs({}, { query: "Green Cafe" });
    expect(data.restaurants.map((r) => r.restaurant_id)).toEqual(["R103"]);
    expect(data.no_match).toBeNull();
  });

  it("names each city when two others have it", async () => {
    const data = await searchAs({ city: "Mumbai" }, { query: "Green Cafe" });
    expect(data.no_match?.message).toContain(
      "Green Cafe 77 is in Pune and Green Cafe 103 is in Bengaluru, but your profile city is Mumbai.",
    );
  });

  it("says it too when the other city was asked for, and still refuses", async () => {
    const ctx = contextFor(db, await createUser(db));
    const result = await searchRestaurants(ctx, { city: "Pune", query: "Green Cafe 77" });
    expect(result).toMatchObject({
      ok: false,
      code: "OTHER_CITY",
      message: `You can only order from restaurants in Bengaluru. ${ELSEWHERE}`,
    });
  });

  it("gives the same guidance on its menu, and the cart still refuses it", async () => {
    const ctx = contextFor(db, await createUser(db));
    const menu = unwrap(await getMenu(ctx, { restaurant_id: "R077" }));
    expect(menu.restaurant.orderable).toBe(false);
    expect(menu.restaurant.unavailable[0].reason).toBe(
      "Green Cafe 77 is in Pune and does not deliver to Bengaluru. To order from it, change " +
        "your city and delivery address in your profile.",
    );
    const added = await addItem(ctx, { dish_id: menu.items[0].dish_id });
    expect(added).toMatchObject({ ok: false, code: "OTHER_CITY" });
  });
});

describe("a dish asked for by name (TW-03)", () => {
  const profile = { city: "Bengaluru", diet: "nonveg" as const, allergens: [] };
  const only = async (query: string) => {
    const data = await searchAs(profile, { query });
    expect(data.restaurants.map((found) => found.restaurant_id)).toEqual(["R031"]);
    return data.restaurants[0];
  };

  it("lists the dishes with exactly that name ahead of better rated partial matches", async () => {
    const found = await only("Biryani Express 31 Fruit Custard");
    expect(found.matching_dishes).toBe(6);
    expect(found.dishes).toHaveLength(5);
    expect(found.dishes.slice(0, 2).map((dish) => dish.dish_id).sort()).toEqual([
      "D0753",
      "D0755",
    ]);
  });

  it.each([
    "Biryani Express 31 Fruit Custard (Special)",
    "fruit custard special from biryani express 31",
    "Fruit-Custard Special, Biryani Express 31",
  ])("finds one variant at one restaurant in a single search: %j", async (query) => {
    const found = await only(query);
    expect(found.dishes.map((dish) => dish.dish_id)).toEqual(["D0775"]);
  });

  it("still gives the whole menu for the restaurant's name alone", async () => {
    expect((await only("Biryani Express 31")).matching_dishes).toBe(25);
  });

  it("keeps the diet and allergen rules on a combined search", async () => {
    const data = await searchAs(
      { ...profile, allergens: ["dairy"] },
      { query: "Biryani Express 31 Fruit Custard" },
    );
    expect(data.restaurants).toEqual([]);
    expect(data.no_match?.filter).toBe("allergens");
  });

  it("keeps the price filter on a combined search", async () => {
    const data = await searchAs(profile, {
      query: "Biryani Express 31 Fruit Custard",
      max_price: 124,
    });
    expect(data.restaurants[0].dishes.map((dish) => dish.dish_id).sort()).toEqual([
      "D0753",
      "D0757",
    ]);
  });

  it("leaves a restaurant out that is closed", async () => {
    const closed = restaurantData.find((r) => r.city === "Bengaluru" && !r.is_open)!;
    const dish = dishData.find((d) => d.restaurant_id === closed.id)!;
    const query = `${closed.name} ${dish.name}`;
    const data = await searchAs(profile, { query });
    expect(data.restaurants).toEqual([]);
    expect(data.no_match?.filter).toBe("open");
  });

  it("finds nothing when the dish is not at the restaurant named", async () => {
    const data = await searchAs(profile, { query: "Biryani Express 31 Masala Dosa" });
    expect(data.restaurants).toEqual([]);
    expect(data.no_match?.filter).toBe("query");
  });
});
