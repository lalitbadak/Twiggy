import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const dietType = pgEnum("diet_type", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegType = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const tokenKind = pgEnum("token_kind", ["session", "mcp"]);

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();
const userRef = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email"), // null for eval users
    passwordHash: text("password_hash"), // scrypt$N$r$p$salt$hash
    isEval: boolean("is_eval").notNull().default(false),
    diet: dietType("diet"),
    // No database check here: an unknown allergen is kept so it can be acted on, not dropped.
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    budget: integer("budget"),
    city: text("city"),
    address: text("address"),
    lat: doublePrecision("lat"), // null means the city's default delivery point
    lng: doublePrecision("lng"),
    profileCompleted: boolean("profile_completed").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_email_uq").on(t.email),
    check("users_email_lower", sql`${t.email} = lower(${t.email})`),
    check("users_credentials", sql`(${t.email} is null) = (${t.passwordHash} is null)`),
    check("users_budget", sql`${t.budget} > 0`),
    check(
      "users_completed",
      sql`not ${t.profileCompleted} or (${t.diet} is not null and ${t.city} is not null)`,
    ),
  ],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    tokenHash: text("token_hash").notNull().unique(), // SHA-256 of a 32-byte random token
    kind: tokenKind("kind").notNull(),
    expiresAt: at("expires_at").notNull(),
    revokedAt: at("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId)],
);

/** What Genie's guard remembers between two messages: one row per user (P31). */
export const genieState = pgTable("genie_state", {
  userId: userRef().primaryKey(),
  chatId: text("chat_id").notNull(),
  turnId: text("turn_id").notNull(), // only the latest turn may write
  pending: jsonb("pending"), // the offer a "yes" would accept, or null
  shown: jsonb("shown").notNull().default(sql`'[]'::jsonb`), // dishes named in the last reply
  budgets: jsonb("budgets").notNull().default(sql`'[]'::jsonb`), // stated, by chat (P35)
  // Named for the current order only (P36). Not the profile's allergens.
  orderAllergens: text("order_allergens").array().notNull().default(sql`'{}'::text[]`),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(), // hashed IP plus route
    windowStart: at("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(), // stored, never returned by tools
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: smallint("price_band").notNull(),
  },
  (t) => [
    index("restaurants_city_cuisine_idx").on(t.city, t.cuisine),
    check("restaurants_id_format", sql`${t.id} ~ '^R[0-9]{3}$'`),
    check("restaurants_price_band", sql`${t.priceBand} between 1 and 4`),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: vegType("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: smallint("spice_level").notNull(),
    allergens: text("allergens").array().notNull(),
    price: integer("price").notNull(), // whole rupees
    prepMinutes: smallint("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [
    index("dishes_restaurant_idx").on(t.restaurantId),
    check("dishes_id_format", sql`${t.id} ~ '^D[0-9]{4}$'`),
    check("dishes_spice", sql`${t.spiceLevel} between 0 and 5`),
    check("dishes_price", sql`${t.price} > 0`),
    check("dishes_prep", sql`${t.prepMinutes} >= 0`),
    check(
      "dishes_allergens",
      sql`${t.allergens} <@ array['gluten','tree_nut','peanut','dairy','soy','egg','shellfish']::text[]`,
    ),
    check("dishes_jain_is_veg", sql`not ${t.jainFriendly} or ${t.vegType} = 'veg'`),
  ],
);

// One cart per user, holding dishes from one restaurant (enforced by the commerce engine).
export const carts = pgTable("carts", {
  userId: userRef().primaryKey(),
  restaurantId: text("restaurant_id").references(() => restaurants.id), // null when empty
  version: integer("version").notNull().default(1), // goes up on every change
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.dishId] }),
    check("cart_items_qty", sql`${t.quantity} between 1 and 50`),
  ],
);

export type OrderSnapshot = {
  restaurantId: string;
  items: { dishId: string; name: string; unitPrice: number; quantity: number }[];
  delivery: { address: string | null; lat: number; lng: number };
  etaMinutes: number;
};

export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: uuid("id").primaryKey().defaultRandom(), // the confirmation_id
    userId: userRef(),
    cartVersion: integer("cart_version").notNull(),
    total: integer("total").notNull(),
    snapshot: jsonb("snapshot").$type<OrderSnapshot>().notNull(),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
    createdAt: createdAt(),
  },
  (t) => [index("order_confirmations_user_idx").on(t.userId)],
);

// Status is not stored. It is read from the stage timestamps, or is cancelled if cancelledAt is set.
export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    confirmationId: uuid("confirmation_id")
      .notNull()
      .unique()
      .references(() => orderConfirmations.id),
    total: integer("total").notNull(),
    address: text("address"),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    placedAt: at("placed_at").notNull().defaultNow(),
    acceptedAt: at("accepted_at").notNull(),
    preparingAt: at("preparing_at").notNull(),
    outForDeliveryAt: at("out_for_delivery_at").notNull(),
    deliveredAt: at("delivered_at").notNull(),
    cancelledAt: at("cancelled_at"),
  },
  (t) => [index("orders_user_placed_idx").on(t.userId, t.placedAt)],
);

export const orderItems = pgTable(
  "order_items",
  {
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    name: text("name").notNull(), // snapshot
    unitPrice: integer("unit_price").notNull(), // snapshot
    quantity: integer("quantity").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.dishId] }),
    check("order_items_qty", sql`${t.quantity} > 0`),
  ],
);
