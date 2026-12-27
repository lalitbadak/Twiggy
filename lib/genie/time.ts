// The time of day in India, so Genie's suggestions can suit it.

export type MealSlot = "breakfast" | "lunch" | "evening snacks" | "dinner" | "late-night";

/** India is UTC+5:30 all year, so this needs no time zone or locale data from the host. */
const IST_OFFSET_MS = 330 * 60_000;

/** The IST hour each slot starts, latest first. Before the first of them it is late-night. */
const SLOTS: [number, MealSlot][] = [
  [23, "late-night"],
  [19, "dinner"],
  [16, "evening snacks"],
  [11, "lunch"],
  [6, "breakfast"],
];

/** The clock in India and the meal it is near, or null for a date that is no date. */
export function istTime(now: Date = new Date()): { clock: string; meal: MealSlot } | null {
  if (!(now instanceof Date)) return null;
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  if (Number.isNaN(ist.getTime())) return null;
  const hour = ist.getUTCHours();
  const minutes = String(ist.getUTCMinutes()).padStart(2, "0");
  return {
    clock: `${hour % 12 || 12}:${minutes} ${hour < 12 ? "AM" : "PM"}`,
    meal: SLOTS.find(([start]) => hour >= start)?.[1] ?? "late-night",
  };
}
