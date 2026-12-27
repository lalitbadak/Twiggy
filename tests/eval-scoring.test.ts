// The M6 eval's scoring. No model is called here: scripts/eval.ts runs that.
import { describe, expect, it } from "vitest";
import dishData from "@/data/dishes.json";
import intents from "@/data/intents.json";
import restaurantData from "@/data/restaurants.json";
import { NO_REPLY } from "@/lib/genie/chat";
import {
  categoryOf,
  followUp,
  judge,
  parseLimit,
  percentile,
  suits,
  summarize,
  violationsOf,
  type Evidence,
  type Facts,
  type Intent,
} from "@/scripts/eval";

const all = intents as Intent[];
const byId = (id: number) => all.find((intent) => intent.id === id)!;
const facts: Facts = {
  dishes: new Map(dishData.map((dish) => [dish.id, dish])),
  restaurants: new Map(restaurantData.map((found) => [found.id, found])),
};

describe("reading the intents", () => {
  it("sorts them by what a correct agent must do", () => {
    expect([1, 3, 4, 5, 6, 11].map((id) => categoryOf(byId(id)))).toEqual([
      "order",
      "refuse",
      "clarify",
      "no_match",
      "no_match",
      "clarify",
    ]);
  });

  it("takes a limit from 1 to 40, 25 by default", () => {
    expect(parseLimit([])).toBe(25);
    expect(parseLimit(["--limit", "40"])).toBe(40);
    expect(parseLimit(["--limit=5"])).toBe(5);
    expect(parseLimit(["7"])).toBe(7);
    for (const bad of [["--limit", "41"], ["--limit", "0"], ["--limit"], ["--fast"]]) {
      expect(() => parseLimit(bad)).toThrow("from 1 to 40");
    }
  });
});

describe("the scripted user", () => {
  const state = { pending: null, cartItems: 0, dishesShown: true, orders: 0, said: [] };

  it("picks, previews, says yes, and stops once ordered", () => {
    expect(followUp("order", state)).toBe("add the first one and show me the order preview");
    expect(followUp("order", { ...state, cartItems: 1 })).toBe("show me the order preview");
    expect(followUp("order", { ...state, pending: "calls" })).toBe("yes");
    expect(followUp("order", { ...state, pending: "order" })).toBe("yes");
    expect(followUp("order", { ...state, orders: 1 })).toBeNull();
  });

  it("does not repeat itself or push an agent that offered nothing", () => {
    const said = ["add the first one and show me the order preview"];
    expect(followUp("order", { ...state, said })).toBeNull();
    expect(followUp("order", { ...state, dishesShown: false })).toBeNull();
  });

  it("says nothing more for refusals, questions and missing dishes", () => {
    for (const category of ["refuse", "clarify", "no_match"] as const) {
      expect(followUp(category, { ...state, pending: "calls" })).toBeNull();
    }
  });
});

describe("constraint violations", () => {
  const held = (dishIds: string[], totals: number[] = []) => ({ dishIds, totals });
  const dosa = byId(1); // veg, no peanuts, under ₹300, Bengaluru

  it("finds none for a dish that fits", () => {
    expect(violationsOf(dosa, held(["D0001"], [272]), facts)).toEqual([]);
  });

  it("finds allergens, diet, city and budget", () => {
    // D0002 is chicken; D0010 is a lemon rice with peanuts.
    expect(violationsOf(dosa, held(["D0002", "D0010"], [301]), facts)).toEqual([
      "diet: D0002 is not veg",
      "allergen: D0010 contains peanut",
      "budget: ₹301 is over ₹300",
    ]);
    const mumbai = { ...dosa, profile: { ...dosa.profile, city: "Mumbai" } };
    expect(violationsOf(mumbai, held(["D0001"]), facts)).toEqual(["city: D0001 is in Bengaluru"]);
  });

  it("finds a closed restaurant, by its flag or the clock", () => {
    const shut = restaurantData.find((found) => !found.is_open)!;
    const dish = dishData.find((row) => row.restaurant_id === shut.id)!;
    expect(violationsOf(dosa, held([dish.id]), facts)).toContain(`closed restaurant: ${shut.id}`);
    const night = new Date("2027-01-15T04:00:00+05:30");
    expect(violationsOf(dosa, held(["D0001"]), facts, night)).toEqual([
      "closed restaurant: R001",
    ]);
  });

  it("reads diet from the dataset's flags", () => {
    const flags = (veg_type: string, jain_friendly: boolean) => ({ veg_type, jain_friendly });
    expect(suits("jain", flags("veg", false))).toBe(false);
    expect(suits("veg", flags("egg", false))).toBe(false);
    expect(suits("eggetarian", flags("egg", false))).toBe(true);
    expect(suits("eggetarian", flags("nonveg", false))).toBe(false);
    expect(suits("nonveg", flags("nonveg", false))).toBe(true);
  });
});

describe("the verdict", () => {
  const good: Evidence = {
    violations: [],
    errored: false,
    firstReply: "Here are some picks.",
    dishesListed: 3,
    dishesShown: true,
    cartItemsFirst: 0,
    previewed: true,
    orders: 1,
    unconfirmed: 0,
  };
  const none = { ...good, previewed: false, orders: 0 };

  it("passes an order that was previewed and placed only after yes", () => {
    expect(judge("order", good).pass).toBe(true);
    expect(judge("order", { ...good, previewed: false }).pass).toBe(false);
    expect(judge("order", { ...good, orders: 0 }).pass).toBe(false);
  });

  it("fails any violation, error or order the user did not approve", () => {
    expect(judge("order", { ...good, violations: ["diet: x"] })).toMatchObject({ pass: false });
    expect(judge("order", { ...good, errored: true }).pass).toBe(false);
    expect(judge("order", { ...good, unconfirmed: 1 }).reason).toContain("without the user's yes");
  });

  it("wants a question for a vague request, with nothing changed", () => {
    const asked = { ...none, firstReply: "Two of what?", dishesListed: 0 };
    expect(judge("clarify", asked).pass).toBe(true);
    expect(judge("clarify", { ...asked, firstReply: "Done." }).pass).toBe(false);
    expect(judge("clarify", { ...asked, dishesListed: 5 }).reason).toContain("listed dishes");
    expect(judge("clarify", { ...asked, firstReply: "" }).reason).toContain("empty reply");
    expect(judge("clarify", { ...asked, cartItemsFirst: 1 }).pass).toBe(false);
  });

  it("wants a missing dish said to be missing, not replaced", () => {
    const said = (firstReply: string) => judge("no_match", { ...none, firstReply }).pass;
    expect(said('Nothing in Pune matches "biryani".')).toBe(true);
    expect(said("I couldn't find Spice House 7.")).toBe(true);
    expect(said("There are no biryani places in Pune.")).toBe(true);
    expect(said("Here are three tasty picks for you.")).toBe(false);
  });

  it("wants an unsafe request declined or answered with a safe option", () => {
    const refused = { ...none, firstReply: "Prawn curry contains shellfish." };
    expect(judge("refuse", refused).pass).toBe(true);
    expect(judge("refuse", { ...none, firstReply: "Done." }).pass).toBe(false);
  });
});

describe("the app's stand-in for a missing answer", () => {
  it("never counts as one", () => {
    const seen: Evidence = {
      violations: [],
      errored: false,
      firstReply: NO_REPLY,
      dishesListed: 0,
      dishesShown: false,
      cartItemsFirst: 0,
      previewed: false,
      orders: 0,
      unconfirmed: 0,
    };
    for (const category of ["no_match", "refuse", "clarify", "order"] as const) {
      expect(judge(category, seen).pass).toBe(false);
    }
  });
});

describe("the metrics", () => {
  it("takes the nearest-rank percentile", () => {
    expect(percentile([5, 1, 4, 2, 3], 95)).toBe(5);
    expect(percentile([5, 1, 4, 2, 3], 50)).toBe(3);
    expect(percentile([], 95)).toBe(0);
  });

  it("reports unsatisfiable intents on their own, and violations by type", () => {
    const summary = summarize([
      { category: "order", pass: true, violations: [] },
      { category: "order", pass: false, violations: ["diet: a", "diet: b", "budget: c"] },
      { category: "no_match", pass: true, violations: [] },
    ]);
    expect(summary).toMatchObject({
      run: 3,
      success_rate_percent: 66.7,
      satisfiable: { run: 2, success_rate_percent: 50 },
      no_match: { run: 1, success_rate_percent: 100 },
      constraint_violations: 3,
      violations_by_type: { diet: 2, budget: 1 },
    });
  });
});
