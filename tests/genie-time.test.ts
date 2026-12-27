import { describe, expect, it } from "vitest";
import { instructions } from "@/lib/genie/prompt";
import { istTime, type MealSlot } from "@/lib/genie/time";

describe("istTime", () => {
  // Each instant is UTC. India is 5 hours 30 minutes ahead.
  it.each<[string, string, MealSlot]>([
    ["2027-01-15T00:29:00Z", "5:59 AM", "late-night"],
    ["2027-01-15T00:30:00Z", "6:00 AM", "breakfast"],
    ["2027-01-15T05:29:00Z", "10:59 AM", "breakfast"],
    ["2027-01-15T05:30:00Z", "11:00 AM", "lunch"],
    ["2027-01-15T06:30:00Z", "12:00 PM", "lunch"],
    ["2027-01-15T10:29:00Z", "3:59 PM", "lunch"],
    ["2027-01-15T10:30:00Z", "4:00 PM", "evening snacks"],
    ["2027-01-15T13:29:00Z", "6:59 PM", "evening snacks"],
    ["2027-01-15T13:30:00Z", "7:00 PM", "dinner"],
    ["2027-01-15T17:29:00Z", "10:59 PM", "dinner"],
    ["2027-01-15T17:30:00Z", "11:00 PM", "late-night"],
    ["2027-01-15T18:29:00Z", "11:59 PM", "late-night"],
    ["2027-01-15T18:30:00Z", "12:00 AM", "late-night"],
    ["2027-01-15T20:00:00Z", "1:30 AM", "late-night"],
  ])("reads %s as %s, %s", (instant, clock, meal) => {
    expect(istTime(new Date(instant))).toEqual({ clock, meal });
  });

  it("reads the present when given no date", () => {
    expect(istTime()?.clock).toMatch(/^(?:1[0-2]|[1-9]):[0-5]\d [AP]M$/);
  });

  it.each([
    ["an invalid date", new Date("not a date")],
    ["NaN", new Date(NaN)],
    ["a date that leaves the range once shifted", new Date(8.64e15)],
    ["null", null as unknown as Date],
    ["a string", "2027-01-15" as unknown as Date],
    ["an object", {} as Date],
  ])("returns null without throwing for %s", (_name, value) => {
    expect(istTime(value)).toBeNull();
  });
});

describe("the time of day in the instructions", () => {
  const profile = { diet: "veg", allergens: [], city: "Delhi", budget: null } as const;
  const at = (now: Date) => instructions({ ...profile, allergens: [] }, null, { now });
  const rules = at(new Date("2027-01-15T10:00:00Z"));

  it("states the time in India and the meal", () => {
    expect(rules).toContain("Current IST time: 3:30 PM (lunch).");
  });

  it("answers an open question from real results, never from a meal word", () => {
    expect(rules).toContain('search with query "" and suggest dishes from the real results');
    expect(rules).toContain('Never search a meal word such as "breakfast" or "late night snacks"');
  });

  it("lets a craving win and invents no opening hours", () => {
    expect(rules).toContain("What the user asks for comes first at any hour");
    expect(rules).toContain("never says a restaurant is open or closed");
    expect(rules).toContain("changes no city, budget, diet or allergen rule");
  });

  it("adds three lines, and none of them for an invalid date", () => {
    const without = at(new Date(NaN)).split("\n");
    const added = rules.split("\n").filter((line) => !without.includes(line));
    expect(added).toHaveLength(3);
    expect(rules.split("\n").filter((line) => !added.includes(line))).toEqual(without);
    expect(without.join("\n")).not.toContain("IST");
  });
});
