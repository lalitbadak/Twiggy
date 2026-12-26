// The tools an assistant gets. The MCP server and Genie both use this list, and every one
// calls the engine in lib/commerce/.
import { z } from "zod";
import { addItem, clearCart, getCart, removeItem, setQuantity } from "../commerce/cart";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../commerce/orders";
import { getProfile } from "../commerce/profile";
import { getMenu, searchRestaurants } from "../commerce/search";
import {
  addItemInput,
  cancelInput,
  menuInput,
  placeInput,
  previewInput,
  removeItemInput,
  searchInput,
  setQuantityInput,
  trackInput,
  type CommerceContext,
  type Result,
} from "../commerce/types";
import {
  cartOutput,
  menuOutput,
  orderOutput,
  previewOutput,
  profileOutput,
  searchOutput,
} from "./schemas";

export interface Tool {
  name: string;
  title: string;
  description: string;
  input: z.ZodType<object, unknown>;
  output: z.ZodType<object, unknown>;
  /** Only reads. */
  readOnly: boolean;
  /** Can take away or cancel something the user had. */
  destructive: boolean;
  run(ctx: CommerceContext, input: object): Promise<Result<object>>;
}

/** Ties each run function to its own input and output types, then forgets them. */
function tool<S extends z.ZodType<object, unknown>, T extends object>(definition: {
  name: string;
  title: string;
  description: string;
  input: S;
  output: z.ZodType<T, unknown>;
  readOnly?: boolean;
  destructive?: boolean;
  run(ctx: CommerceContext, input: z.output<S>): Promise<Result<T>>;
}): Tool {
  const { readOnly = false, destructive = false, run, ...rest } = definition;
  return { ...rest, readOnly, destructive, run: (ctx, input) => run(ctx, input as z.output<S>) };
}

const nothing = z.object({});

/** The 8 required tools first, then the 4 extensions (P28). */
export const TOOLS: readonly Tool[] = [
  tool({
    name: "search_restaurants",
    title: "Search restaurants",
    description:
      "Find restaurants and dishes in the user's city. The profile's diet and allergens are " +
      "always applied. If nothing matches, no_match says which filter removed the last " +
      "candidate: tell the user, and don't swap in something else.",
    input: searchInput,
    output: searchOutput,
    readOnly: true,
    run: searchRestaurants,
  }),
  tool({
    name: "get_menu",
    title: "Get a menu",
    description:
      "One restaurant's menu. items suit this user. blocked lists the rest with reasons. " +
      "Check restaurant.orderable before adding.",
    input: menuInput,
    output: menuOutput,
    readOnly: true,
    run: getMenu,
  }),
  tool({
    name: "add_to_cart",
    title: "Add to cart",
    description:
      "Add a dish to the cart. A cart holds one restaurant at a time and at most 50 of a dish. " +
      "Refused if the dish breaks the user's diet or allergens, or the restaurant can't take " +
      "orders.",
    input: addItemInput,
    output: cartOutput,
    run: addItem,
  }),
  tool({
    name: "view_cart",
    title: "View cart",
    description: "The current cart with its total and delivery time.",
    input: nothing,
    output: cartOutput,
    readOnly: true,
    run: (ctx) => getCart(ctx),
  }),
  tool({
    name: "preview_order",
    title: "Preview the order",
    description:
      "Check the cart and get a confirmation_id. It places nothing. Show the user the items, " +
      "total, delivery time, address and warnings, and wait for an explicit yes before " +
      "place_order.",
    input: previewInput,
    output: previewOutput,
    run: previewOrder,
  }),
  tool({
    name: "place_order",
    title: "Place the order",
    description:
      "Place a previewed order. Call it only after the user said yes to that preview. The " +
      "confirmation_id lasts 10 minutes and works once. Above ₹2,000, ask the user a second " +
      "time and set confirm_large_order.",
    input: placeInput,
    output: orderOutput,
    run: placeOrder,
  }),
  tool({
    name: "track_order",
    title: "Track an order",
    description: "Status, timeline and delivery time of an order.",
    input: trackInput,
    output: orderOutput,
    readOnly: true,
    run: trackOrder,
  }),
  tool({
    name: "cancel_order",
    title: "Cancel an order",
    description:
      "Cancel an order that has not left the restaurant yet. Only when the user asks for it.",
    input: cancelInput,
    output: orderOutput,
    destructive: true,
    run: cancelOrder,
  }),
  tool({
    name: "update_cart_item",
    title: "Change a quantity",
    description:
      'Set how many of a dish already in the cart, for example "make it two". 0 removes it.',
    input: setQuantityInput,
    output: cartOutput,
    destructive: true,
    run: setQuantity,
  }),
  tool({
    name: "remove_from_cart",
    title: "Remove from cart",
    description: "Remove one dish from the cart.",
    input: removeItemInput,
    output: cartOutput,
    destructive: true,
    run: removeItem,
  }),
  tool({
    name: "clear_cart",
    title: "Clear the cart",
    description:
      "Empty the cart, which is needed before ordering from another restaurant. Only when the " +
      "user agrees.",
    input: nothing,
    output: cartOutput,
    destructive: true,
    run: (ctx) => clearCart(ctx),
  }),
  tool({
    name: "get_profile",
    title: "Get the profile",
    description:
      "The user's diet, allergens, default budget and city. Call it before suggesting food.",
    input: nothing,
    output: profileOutput,
    readOnly: true,
    run: (ctx) => getProfile(ctx),
  }),
];
