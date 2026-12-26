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

// Input schemas, shared so REST and MCP accept exactly the same things.

const diet = z.enum(dietType.enumValues);
const allergenWords = z.array(z.string().max(40)).max(20);
const spice = z.int().min(0).max(5);
const catalogId = z.string().min(1).max(20);
const recordId = z.string().min(1).max(60);
const rupees = z.int().positive();

export const searchInput = z.object({
  city: z.string().max(40).optional(),
  query: z.string().trim().max(80).optional(),
  cuisine: z.string().trim().max(40).optional(),
  diet: diet.optional(),
  exclude_allergens: allergenWords.optional(),
  min_spice: spice.optional(),
  max_spice: spice.optional(),
  max_price: rupees.optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.int().positive().optional(),
  include_closed: z.boolean().optional(),
  sort: z.enum(["rating", "eta", "price"]).default("rating"),
  limit: z.int().min(1).max(20).default(10),
});

export const menuInput = z.object({
  restaurant_id: catalogId,
  diet: diet.optional(),
  exclude_allergens: allergenWords.optional(),
});

const safetyChoices = {
  exclude_allergens: allergenWords.optional(),
  accept_unchecked_allergens: z.boolean().optional(),
};

export const addItemInput = z.object({
  dish_id: catalogId,
  quantity: z.int().min(1).max(1000).default(1),
  ...safetyChoices,
});

export const setQuantityInput = z.object({
  dish_id: catalogId,
  quantity: z.int().min(0).max(1000), // 0 removes the dish
  ...safetyChoices,
});

export const removeItemInput = z.object({ dish_id: catalogId });

export const previewInput = z.object({ budget: rupees.optional(), ...safetyChoices });

export const placeInput = z.object({
  confirmation_id: recordId,
  confirm_large_order: z.boolean().optional(),
});

export const trackInput = z.object({ order_id: recordId.optional() }); // none = latest order

export const cancelInput = z.object({ order_id: recordId });

export const listOrdersInput = z.object({ limit: z.int().min(1).max(50).default(10) });

export type SearchInput = z.input<typeof searchInput>;
export type MenuInput = z.input<typeof menuInput>;
export type AddItemInput = z.input<typeof addItemInput>;
export type SetQuantityInput = z.input<typeof setQuantityInput>;
export type RemoveItemInput = z.input<typeof removeItemInput>;
export type PreviewInput = z.input<typeof previewInput>;
export type PlaceInput = z.input<typeof placeInput>;
export type TrackInput = z.input<typeof trackInput>;
export type CancelInput = z.input<typeof cancelInput>;
export type ListOrdersInput = z.input<typeof listOrdersInput>;
