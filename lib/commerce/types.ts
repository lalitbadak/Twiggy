import { z } from "zod";
import type { Db } from "../db";
import { dietType } from "../db/schema";
import type { Settings } from "./delivery";

export type Diet = (typeof dietType.enumValues)[number];

/** What every commerce function runs with. REST routes and MCP tools build the same thing. */
export interface CommerceContext {
  db: Db;
  /** The authenticated user. The profile is re-read from the database on every call. */
  user: { id: string };
  now?: Date;
  /** Overrides the environment settings, mainly for tests. */
  settings?: Partial<Settings>;
}

export type RefusalCode =
  | "INVALID_INPUT"
  | "PROFILE_INCOMPLETE"
  | "NOT_FOUND"
  | "OTHER_CITY"
  | "RESTAURANT_CLOSED"
  | "OUTSIDE_OPENING_HOURS"
  | "DIET_CONFLICT"
  | "ALLERGEN_CONFLICT"
  | "UNCHECKED_ALLERGENS"
  | "DIFFERENT_RESTAURANT"
  | "QUANTITY_LIMIT"
  | "NOT_IN_CART"
  | "EMPTY_CART"
  | "OVER_BUDGET"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "DELIVERY_CHANGED"
  | "PRICE_CHANGED"
  | "LARGE_ORDER_NOT_CONFIRMED"
  | "TOO_LATE_TO_CANCEL"
  | "ALREADY_CANCELLED";

/** A "no" with a reason. It is a value, not an exception, so each caller presents it its own way. */
export interface Refusal {
  ok: false;
  code: RefusalCode;
  message: string;
  details?: Record<string, unknown>;
}

export type Result<T> = { ok: true; data: T } | Refusal;

export const ok = <T>(data: T) => ({ ok: true as const, data });

export function refuse(
  code: RefusalCode,
  message: string,
  details?: Record<string, unknown>,
): Refusal {
  return { ok: false, code, message, ...(details && { details }) };
}

class Rollback extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

/** Runs writes in one transaction. A refusal rolls everything back, so it changes nothing. */
export async function atomically<T>(
  db: Db,
  work: (tx: Db) => Promise<Result<T>>,
): Promise<Result<T>> {
  try {
    return await db.transaction(async (tx) => {
      const result = await work(tx);
      if (!result.ok) throw new Rollback(result);
      return result;
    });
  } catch (error) {
    if (error instanceof Rollback) return error.refusal;
    throw error;
  }
}

export function parseInput<S extends z.ZodType>(schema: S, input: unknown): Result<z.output<S>> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  const problems = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
    .join("; ");
  return refuse("INVALID_INPUT", problems);
}

// Input schemas, shared so REST and MCP accept exactly the same things. The descriptions are
// what an assistant reads in the MCP tool list.

const diet = z.enum(dietType.enumValues);
const allergenWords = z.array(z.string().max(40)).max(20);
const excluded = allergenWords
  .optional()
  .describe("Allergens to avoid for this request, as well as the profile's.");
const spice = z.int().min(0).max(5);
const catalogId = z.string().min(1).max(20);
const recordId = z.string().min(1).max(60);
const rupees = z.int().positive();
const restaurantId = catalogId.describe("A restaurant id such as R001.");
const dishId = catalogId.describe("A dish id such as D0001.");

export const searchInput = z.object({
  city: z.string().max(40).optional().describe("Only the user's own city is accepted."),
  query: z.string().trim().max(80).optional().describe("Words from a dish or restaurant name."),
  cuisine: z.string().trim().max(40).optional(),
  diet: diet.optional().describe("Can only narrow the profile's diet, never widen it."),
  exclude_allergens: excluded,
  min_spice: spice.optional().describe('Spice level 0 to 5. "Spicy" means 3 or higher.'),
  max_spice: spice.optional(),
  max_price: rupees.optional().describe("Highest price of one dish, in rupees."),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.int().positive().optional().describe("Longest delivery time in minutes."),
  include_closed: z.boolean().optional().describe("Also list restaurants that can't take orders."),
  sort: z.enum(["rating", "eta", "price"]).default("rating"),
  limit: z.int().min(1).max(20).default(10).describe("How many restaurants to return."),
});

export const menuInput = z.object({
  restaurant_id: restaurantId,
  diet: diet.optional().describe("Can only narrow the profile's diet, never widen it."),
  exclude_allergens: excluded,
});

const safetyChoices = {
  exclude_allergens: excluded,
  accept_unchecked_allergens: z
    .boolean()
    .optional()
    .describe("Only after the user agrees to go ahead despite allergens with no dish data."),
};

/** The most of one dish a cart can hold (OS1). */
export const MAX_QUANTITY = 50;

// The tool schemas advertise the cart's maximum. The engine is what enforces it, so that more
// than 50 is refused as QUANTITY_LIMIT on every route. Only absurd numbers fail validation.
const quantityFrom = (least: number) =>
  z.int().min(least).max(1000).meta({ maximum: MAX_QUANTITY });

export const addItemInput = z.object({
  dish_id: dishId,
  quantity: quantityFrom(1)
    .default(1)
    .describe("How many to add, on top of the cart. A cart holds at most 50 of a dish."),
  ...safetyChoices,
});

export const setQuantityInput = z.object({
  dish_id: dishId,
  quantity: quantityFrom(0).describe("The new quantity, at most 50. 0 removes the dish."),
  ...safetyChoices,
});

export const removeItemInput = z.object({ dish_id: dishId });

export const previewInput = z.object({
  budget: rupees
    .optional()
    .describe("A budget the user stated for this order, in rupees. It is a hard cap."),
  ...safetyChoices,
});

export const confirmationInput = z.object({ confirmation_id: recordId });

export const placeInput = z.object({
  confirmation_id: recordId.describe("From preview_order, after the user said yes to it."),
  confirm_large_order: z
    .boolean()
    .optional()
    .describe("Only after a second confirmation from the user, for totals above ₹2,000."),
});

export const trackInput = z.object({
  order_id: recordId.optional().describe("Leave out for the latest order."),
});

export const cancelInput = z.object({ order_id: recordId });

export const listOrdersInput = z.object({ limit: z.int().min(1).max(50).default(10) });

export type SearchInput = z.input<typeof searchInput>;
export type MenuInput = z.input<typeof menuInput>;
export type AddItemInput = z.input<typeof addItemInput>;
export type SetQuantityInput = z.input<typeof setQuantityInput>;
export type RemoveItemInput = z.input<typeof removeItemInput>;
export type PreviewInput = z.input<typeof previewInput>;
export type PlaceInput = z.input<typeof placeInput>;
export type ConfirmationInput = z.input<typeof confirmationInput>;
export type TrackInput = z.input<typeof trackInput>;
export type CancelInput = z.input<typeof cancelInput>;
export type ListOrdersInput = z.input<typeof listOrdersInput>;
