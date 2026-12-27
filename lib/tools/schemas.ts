// What each tool returns. Every object is strict, so a field that isn't listed here (a
// restaurant description, say) fails the call instead of reaching the model.
import { z } from "zod";
import type { CartView } from "../commerce/cart";
import { CITIES } from "../commerce/cities";
import type { OrderView, PreviewData } from "../commerce/orders";
import type { ProfileData } from "../commerce/profile";
import type { MenuData, SearchData } from "../commerce/search";
import { dietType, vegType } from "../db/schema";

const words = z.array(z.string());

const block = z.strictObject({
  code: z.enum([
    "OTHER_CITY",
    "RESTAURANT_CLOSED",
    "OUTSIDE_OPENING_HOURS",
    "DIET_CONFLICT",
    "ALLERGEN_CONFLICT",
  ]),
  reason: z.string(),
});

const restaurantFields = {
  restaurant_id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  price_band: z.int().describe("1 is the cheapest, 4 the most expensive."),
  open_hours: z.string(),
  is_open: z.boolean(),
  orderable: z.boolean(),
  unavailable: z.array(block).describe("Why nothing can be ordered here. Empty if it can."),
};

const dishFields = {
  dish_id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  price: z.int().describe("Whole rupees."),
  veg_type: z.enum(vegType.enumValues),
  jain_friendly: z.boolean(),
  spice_level: z.int(),
  allergens: words,
  rating: z.number(),
  prep_minutes: z.int(),
  eta_minutes: z.int().nullable().describe("Null if the restaurant doesn't deliver to the user."),
};

const dish = z.strictObject(dishFields);
const restaurant = z.strictObject(restaurantFields);

export const searchOutput = z.strictObject({
  city: z.enum(CITIES),
  total_restaurants: z.int(),
  restaurants: z.array(
    z.strictObject({
      ...restaurantFields,
      eta_minutes: z.int(),
      matching_dishes: z.int(),
      dishes: z.array(dish).describe("Up to 5 matching dishes. get_menu has the full list."),
    }),
  ),
  no_match: z
    .strictObject({
      filter: z.enum([
        "cuisine",
        "query",
        "open",
        "min_rating",
        "diet",
        "allergens",
        "spice",
        "max_price",
        "max_eta_minutes",
      ]),
      message: z.string(),
    })
    .nullable()
    .describe("Set when nothing matched: the filter that removed the last candidate."),
  unchecked_allergens: words,
}) satisfies z.ZodType<SearchData>;

export const menuOutput = z.strictObject({
  restaurant,
  items: z.array(dish).describe("Dishes that suit the user."),
  blocked: z
    .array(z.strictObject({ ...dishFields, reasons: z.array(block) }))
    .describe("Dishes that do not suit the user, with the reasons."),
  unchecked_allergens: words,
}) satisfies z.ZodType<MenuData>;

const lineFields = {
  dish_id: z.string(),
  name: z.string(),
  unit_price: z.int(),
  quantity: z.int(),
  line_total: z.int(),
};

export const cartOutput = z.strictObject({
  restaurant: restaurant.nullable(),
  items: z.array(z.strictObject({ ...lineFields, allergens: words, blocked: z.array(block) })),
  total: z.int(),
  eta_minutes: z.int().nullable(),
  version: z.int(),
  unchecked_allergens: words,
  order_allergens: words
    .optional()
    .describe("Allergens named for this order only, on top of the profile's."),
}) satisfies z.ZodType<CartView>;

const orderRestaurant = z.strictObject({ restaurant_id: z.string(), name: z.string() });
const lines = z.array(z.strictObject(lineFields));

export const previewOutput = z.strictObject({
  confirmation_id: z.string().describe("Pass to place_order once the user says yes."),
  expires_at: z.string(),
  cart_version: z.int().describe("Any later change to the cart voids this preview."),
  restaurant: orderRestaurant,
  items: lines,
  total: z.int(),
  eta_minutes: z.int(),
  delivery_address: z.string().nullable(),
  requires_large_order_confirmation: z.boolean(),
  warnings: words.describe("Tell the user each of these."),
  unchecked_allergens: words,
}) satisfies z.ZodType<PreviewData>;

export const orderOutput = z.strictObject({
  order_id: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  restaurant: orderRestaurant,
  items: lines,
  total: z.int(),
  eta_minutes: z.int(),
  minutes_remaining: z.int(),
  can_cancel: z.boolean(),
  delivery_address: z.string().nullable(),
  placed_at: z.string(),
  accepted_at: z.string(),
  preparing_at: z.string(),
  out_for_delivery_at: z.string(),
  delivered_at: z.string(),
  cancelled_at: z.string().nullable(),
}) satisfies z.ZodType<OrderView>;

export const profileOutput = z.strictObject({
  diet: z.enum(dietType.enumValues),
  allergens: words,
  budget: z.int().nullable().describe("The default budget in rupees. It can be exceeded."),
  city: z.enum(CITIES),
}) satisfies z.ZodType<ProfileData>;
