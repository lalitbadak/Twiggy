// What Genie is told about diet, order status and money (DEF-13, DEF-14, DEF-15).
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem } from "@/lib/commerce/cart";
import type { Db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { liveNote, readLive } from "@/lib/genie/live";
import { instructions } from "@/lib/genie/prompt";
import { contextFor, createCatalogDb, createUser, TIMEOUT, unwrap } from "./helpers/commerce";

/** R001, Bengaluru: none of the first two has an allergen. */
const DOSA = "D0001"; // veg, not jain friendly
const CHICKEN = "D0002"; // nonveg
const UPMA = "D0003"; // veg, jain friendly, gluten and tree nuts

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createCatalogDb());
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

async function cartItems(ctx: Parameters<typeof readLive>[0]) {
  const note = liveNote(await readLive(ctx, "test"));
  return JSON.parse(note.slice(note.indexOf("{"))).cart.items as Record<string, unknown>[];
}

describe("the live cart state (DEF-13)", () => {
  it("carries each dish's diet flags and allergens from the catalog", async () => {
    const ctx = contextFor(db, await createUser(db));
    for (const dish_id of [DOSA, CHICKEN, UPMA]) unwrap(await addItem(ctx, { dish_id }));

    expect(await cartItems(ctx)).toEqual([
      expect.objectContaining({
        dish_id: DOSA,
        veg_type: "veg",
        is_veg: true,
        is_jain: false,
        allergens: [],
      }),
      expect.objectContaining({ dish_id: CHICKEN, veg_type: "nonveg", is_veg: false }),
      expect.objectContaining({
        dish_id: UPMA,
        is_veg: true,
        is_jain: true,
        allergens: ["gluten", "tree_nut"],
      }),
    ]);
  });

  it("keeps the flags on a dish the profile now blocks", async () => {
    const user = await createUser(db);
    const ctx = contextFor(db, user);
    for (const dish_id of [CHICKEN, UPMA]) unwrap(await addItem(ctx, { dish_id }));
    await db.update(users).set({ diet: "jain" }).where(eq(users.id, user.id));

    const [chicken, upma] = await cartItems(ctx);
    expect(chicken).toMatchObject({ is_veg: false, is_jain: false });
    expect(chicken.blocked).toHaveLength(1);
    expect(upma).toMatchObject({ is_jain: true });
    expect(upma.blocked).toBeUndefined();
  });
});

describe("the grounding rules", () => {
  const rules = instructions(
    { diet: "jain", allergens: [], city: "Mumbai", budget: null } as never,
    null,
  );

  it("judges diet only from the data flags (DEF-13)", () => {
    expect(rules).toContain("Never work them out from a dish's name");
    expect(rules).toContain("flagged jain friendly is fine for a Jain diet");
  });

  it("does not call an accepted order preparing (DEF-14)", () => {
    expect(rules).toContain("ACCEPTED: the restaurant accepted it and has not started");
  });

  it("forbids claims of a payment or refund (DEF-15)", () => {
    expect(rules).toContain("no payments and has no refunds");
  });

  it("says where an other-city restaurant is, and never moves the user there (F-09)", () => {
    expect(rules).toContain("tell the user which city it is in, that their profile city is Mumbai");
    expect(rules).toContain("changing their city and delivery address on the Profile page");
    expect(rules).toContain("You cannot change either.");
  });

  it("asks for no Markdown tables or links (F-11)", () => {
    expect(rules).toContain("Never use Markdown tables or Markdown links.");
  });

  it("searches without a query for diet and meal words, keeping any filter asked for", () => {
    expect(rules).toContain("a query only when the user names a dish or a restaurant");
    expect(rules).toContain("leave query out");
    expect(rules).toContain("Put a diet the user asks for in diet, an allergen in exclude_allergens");
  });

  it("does not ask for the profile it already has", () => {
    expect(rules).toContain("already applied, so don't call get_profile");
    expect(rules).toContain("after the user says they changed it");
  });

  it("forbids inventing a name for the user", () => {
    expect(rules).toContain("holds no name for the user. Never invent one.");
  });
});

describe("the Hinglish rules", () => {
  const rules = instructions({ diet: "veg", allergens: [], city: "Delhi", budget: null }, null);

  it("mirror the latest message and keep tool arguments in English", () => {
    expect(rules).toContain("Judge that by the latest message alone.");
    expect(rules).toContain("reply in polite Hinglish in Roman letters");
    expect(rules).toContain("Tool arguments are always plain English");
    expect(rules).toContain("change no rule: preview first");
  });

  it("add to the English rule without replacing it", () => {
    expect(rules).toContain("Reply briefly, in English, or in Hinglish if the user writes that way.");
  });
});
