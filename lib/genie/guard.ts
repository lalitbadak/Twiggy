// The Zero-Action guard (P30). The model may ask for any change; this decides whether the user
// did. If they did, it runs. If not, it is held until their next "yes". place_order is never
// offered to the model at all: only the server calls it, after that yes.
import { eq } from "drizzle-orm";
import { getCart, lockCart, type CartView } from "../commerce/cart";
import { listOrders, voidPreviews, type OrderView, type PreviewData } from "../commerce/orders";
import { getMenu, type DishView } from "../commerce/search";
import type { CommerceContext } from "../commerce/types";
import { dishes } from "../db/schema";
import { TOOLS, type Tool } from "../tools/definitions";
import { internalError, runTool, type ToolError, type ToolOutcome } from "../tools/run";
import { describeError } from "../api/respond";
import {
  clausesAsking,
  nameKey,
  namesDish,
  namesInOrder,
  namesNothing,
  readDiet,
  pointsOnly,
  readOrdinal,
  readSwap,
  saysName,
  saysNoOrder,
  saysPrices,
  saysQuantity,
  saysSwap,
  variantOf,
  variantsSaid,
  wanted,
  wantsPreview,
  wholeCart,
  words,
} from "./intent";
import type { Call, Memory, Pending, ShownDish } from "./state";

/** The tools that change what the user has. */
export const CHANGING = new Set([
  "add_to_cart",
  "update_cart_item",
  "remove_from_cart",
  "clear_cart",
  "cancel_order",
  "place_order",
]);

export const MODEL_TOOLS = TOOLS.filter((tool) => tool.name !== "place_order");

export const NOT_PLACED = "I haven't placed any order.";

const toolNamed = (name: string) => TOOLS.find((tool) => tool.name === name)!;

type Input = Record<string, unknown>;

/** What to do about the model's pick: ask which, use another dish, or not add it unasked. */
type Verdict =
  | ({ kind: "ask" } & Omit<Choice, "quantity">)
  | { kind: "swap"; dish_id: string; name: string }
  | { kind: "unsure" }
  | null;

/** Dishes under one name that only the user can choose between (TW-03). */
interface Choice {
  options: DishView[];
  restaurant: string;
  quantity: number;
}

/** Thrown to undo a transaction. */
class Rollback extends Error {}

/**
 * Runs one call. A change that raises the cart above the stated budget is reported as refused,
 * so the caller's transaction has to undo it (P35). `start` is the total before all the calls
 * it runs with, so a swap that lowers the cart is not refused half way.
 */
async function runCapped(
  ctx: CommerceContext,
  call: Call,
  requestId: string,
  budget: number | null,
  start: number,
): Promise<ToolOutcome> {
  const tool = toolNamed(call.tool);
  const raises = call.tool === "add_to_cart" || call.tool === "update_cart_item";
  if (budget === null || !raises) return runTool(tool, ctx, call.input, requestId);

  const outcome = await runTool(tool, ctx, call.input, requestId);
  if (!outcome.ok) return outcome;
  const { total, items } = outcome.data as unknown as CartView;
  // Lowering a cart that is already over is always allowed.
  if (total <= budget || total <= start) return outcome;
  const name = items.find((item) => item.dish_id === call.input.dish_id)?.name;
  const failure: ToolError = {
    error: `${name} was not added: the cart would be ₹${total}, over your ₹${budget} budget.`,
    code: "OVER_BUDGET",
    details: { total, budget },
  };
  return { ok: false, failure };
}

/**
 * Runs the calls in one transaction. It commits only if asked to and every one succeeds.
 * `ready` runs first, inside it, and can stop the lot.
 */
async function inTransaction(
  ctx: CommerceContext,
  calls: Call[],
  requestId: string,
  budget: number | null,
  commit: boolean,
  ready?: (tx: CommerceContext["db"]) => Promise<boolean>,
) {
  const results: { call: Call; outcome: ToolOutcome }[] = [];
  try {
    await ctx.db.transaction(async (tx) => {
      if (ready && !(await ready(tx))) throw new Rollback();
      let start = 0;
      if (budget !== null) {
        const cart = await getCart({ ...ctx, db: tx });
        if (cart.ok) start = cart.data.total;
      }
      for (const call of calls) {
        const outcome = await runCapped({ ...ctx, db: tx }, call, requestId, budget, start);
        results.push({ call, outcome });
        if (!outcome.ok) throw new Rollback();
      }
      if (!commit) throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return results;
}

/**
 * What a "yes" runs: the offered calls, all of them or none. Given the cart version they were
 * offered on, it returns null and runs nothing if the cart has moved on.
 */
export async function applyCalls(
  ctx: CommerceContext,
  calls: Call[],
  requestId: string,
  budget: number | null,
  version?: number,
) {
  let moved = false;
  const unmoved = async (tx: CommerceContext["db"]) => {
    moved = version !== undefined && (await lockCart(tx, ctx.user.id)).version !== version;
    return !moved;
  };
  const results = await inTransaction(ctx, calls, requestId, budget, true, unmoved);
  return moved ? null : results;
}

/** An offer that could change nothing but an order's cancellation, whatever the cart holds. */
export const onlyCancels = (calls: Call[]) => calls.every((c) => c.tool === "cancel_order");

/** The words for a held call, from the cart or order as it would then be. */
function offerFor(call: Call, after: object, before: CartView["items"]): string {
  const { dish_id, quantity = 1, accept_unchecked_allergens } = call.input;
  const cart = after as CartView;
  const line = cart.items?.find((item) => item.dish_id === dish_id);
  const old = before.find((item) => item.dish_id === dish_id);
  const name = line?.name ?? old?.name ?? String(dish_id);
  const warning = accept_unchecked_allergens
    ? ` (there is no allergen data on ${cart.unchecked_allergens.join(", ")})`
    : "";
  switch (call.tool) {
    case "add_to_cart":
      return (
        `add ${quantity} × ${name} (₹${line?.unit_price} each) ` +
        `from ${cart.restaurant?.name}${warning}`
      );
    case "update_cart_item":
      return quantity === 0 ? `remove ${name}` : `change ${name} to ${quantity}${warning}`;
    case "remove_from_cart":
      return `remove ${name}`;
    case "clear_cart": {
      return `empty the cart (${before.length} ${before.length === 1 ? "item" : "items"})`;
    }
    default: {
      const order = after as OrderView;
      return `cancel the ₹${order.total} order from ${order.restaurant.name}`;
    }
  }
}

/** What happened, in the app's words, after a "yes". `previewed` if a preview follows. */
export function doneText(
  results: { call: Call; outcome: ToolOutcome }[],
  previewed = false,
): string {
  let total: number | undefined;
  const sentences = results.map(({ call, outcome }) => {
    if (!outcome.ok) return "";
    const cart = outcome.data as unknown as CartView;
    const order = outcome.data as unknown as OrderView;
    if (call.tool === "place_order") {
      return (
        `Order placed: ₹${order.total} from ${order.restaurant.name}, about ` +
        `${order.eta_minutes} minutes away. Order id ${order.order_id}.`
      );
    }
    if (call.tool === "cancel_order") {
      return `Cancelled the ₹${order.total} order from ${order.restaurant.name}.`;
    }
    total = cart.total;
    const { dish_id, quantity = 1 } = call.input;
    const line = cart.items.find((item) => item.dish_id === dish_id);
    if (call.tool === "clear_cart") return "Emptied the cart.";
    if (call.tool === "add_to_cart") return `Added ${quantity} × ${line?.name}.`;
    return line ? `${line.name} is now ${quantity}.` : "Removed it.";
  });
  const cleared = results.some(({ call }) => call.tool === "clear_cart");
  if (total) sentences.push(`The cart total is ₹${total}.`);
  else if (total === 0 && !cleared) sentences.push("The cart is now empty.");
  if (!previewed && results.some(({ call }) => call.tool === "add_to_cart")) {
    sentences.push('Say "checkout" to see the order preview.');
  }
  return sentences.join(" ");
}

/** The preview in one line, and the warnings to go with it. */
function previewParts(preview: PreviewData) {
  const items = preview.items.map((item) => `${item.quantity} × ${item.name}`).join(", ");
  const to = preview.delivery_address ?? "your city's default delivery point";
  return {
    line:
      `${preview.restaurant.name}: ${items}, ₹${preview.total}, about ` +
      `${preview.eta_minutes} minutes, to ${to}`,
    // The engine's large-order warning is written for MCP clients, so it is left out here.
    notes: preview.warnings.filter((warning) => !warning.includes("confirm_large_order")),
  };
}

export function previewQuestion(preview: PreviewData): string {
  const { line, notes } = previewParts(preview);
  if (preview.requires_large_order_confirmation) {
    notes.unshift("It is above ₹2,000, so I will ask you twice.");
  }
  return [`Place this order from ${line}?`, ...notes, "Reply yes."].join(" ");
}

/** A preview shown to a user who said not to order: it asks nothing. */
export function previewSummary(preview: PreviewData): string {
  const { line, notes } = previewParts(preview);
  return [`Preview from ${line}.`, ...notes].join(" ");
}

/** preview_order under the budget stated in chat, whether or not the caller passed it. */
export function previewWith(
  ctx: CommerceContext,
  requestId: string,
  input: Input,
  budget: number | null,
  cleared = false,
): Promise<ToolOutcome> {
  const checked = { ...input };
  // Never a looser budget than the stated one.
  if (budget !== null) {
    checked.budget = Math.min((input.budget as number | undefined) ?? budget, budget);
  } else if (cleared) {
    // The model may still be passing the budget the user has just dropped.
    delete checked.budget;
  }
  return runTool(toolNamed("preview_order"), ctx, checked, requestId);
}

const isRemoval = ({ tool, input }: Call) =>
  tool === "remove_from_cart" ||
  tool === "clear_cart" ||
  (tool === "update_cart_item" && input.quantity === 0);

/** The dishes the reply names, those it lists first in front, so "the first one" works. */
function namedIn(reply: string, seen: ShownDish[]): ShownDish[] {
  const said = words(reply);
  const named = seen.filter((dish) => saysName(said, dish.name));
  // What each name in the list means. A dish's full name comes before its name without a
  // bracket, so "Idli Sambar" is not taken for "Idli Sambar (Combo)".
  const meant = namesInOrder(said, named.map((dish) => dish.name)).map((key) => {
    const exact = named.filter((dish) => words(dish.name).join(" ") === key);
    return exact.length > 0 ? exact : named.filter((dish) => nameKey(dish.name) === key);
  });
  const ranked = named.map((dish) => {
    const at = meant.findIndex((group) => group.includes(dish));
    // Two dishes under one name can't be told apart by their place in the list.
    const nth = at >= 0 && meant[at].length === 1 ? at : undefined;
    return { dish, at: at < 0 ? meant.length : at, nth };
  });
  return ranked
    .sort((a, b) => a.at - b.at)
    .slice(0, 10)
    .map(({ dish, nth }) => ({ ...dish, ...(nth !== undefined && { nth }) }));
}

/** The dishes in any tool result, whichever shape it has. */
function dishesIn(data: object): ShownDish[] {
  type Row = {
    dish_id: string;
    name: string;
    price?: number;
    unit_price?: number;
    restaurant_id?: string;
  };
  const {
    restaurants = [],
    items = [],
    restaurant,
  } = data as {
    restaurants?: { dishes: Row[] }[];
    items?: Row[];
    /** Carts, menus, previews and orders name their one restaurant here. */
    restaurant?: { restaurant_id: string } | null;
  };
  return [...restaurants.flatMap((found) => found.dishes), ...items].map((row) => ({
    dish_id: row.dish_id,
    name: row.name,
    price: row.price ?? row.unit_price ?? 0,
    restaurant_id: row.restaurant_id ?? restaurant?.restaurant_id,
  }));
}

const BUDGET_WORD = /\b(?:budget|limit)\b/;
const TURNED_DOWN =
  /\b(?:not added|couldnt|cant|cannot|wont|unable|exceed\w*|over|above|more than|too (?:expensive|much|high|costly)|blocked|refused|doesnt fit|zyada|jyada|nahi)\b/;
const CLAIMS_ADDED = /\b(?:ive added|i have added|i added|added it|has been added)\b/;

/** Whether the model's own words already tell the user that the budget stopped it. */
export function explainsBudget(text: string): boolean {
  const said = words(text).join(" ");
  return BUDGET_WORD.test(said) && TURNED_DOWN.test(said) && !CLAIMS_ADDED.test(said);
}

/** One message's worth of tool calls. */
export function createTurn(options: {
  ctx: CommerceContext;
  requestId: string;
  message: string;
  shown: ShownDish[];
  /** The budget that holds for this message, if any. */
  budget: number | null;
  /** This message dropped the budget. */
  cleared?: boolean;
  /** The offer the last reply left, which this message did not accept. */
  previous?: Pending | null;
  /** Allergens named for this order (P36). */
  avoid?: string[];
}) {
  const { ctx, requestId, message, shown, budget, cleared = false, previous } = options;
  const { avoid = [] } = options;
  const diet = readDiet(message);
  const swap = readSwap(message);
  const asks = (change: "add" | "remove" | "clear") => clausesAsking(message, change).length > 0;
  /** The message trades one thing for another, so neither half may happen without the other. */
  const substituting = swap !== null || ((asks("remove") || asks("clear")) && asks("add"));
  const previewWanted = wantsPreview(message);
  /** A preview is then shown with nothing to say yes to. */
  const noOrder = saysNoOrder(message);
  /** Removals waiting to run in one transaction with their replacement. */
  const staged: Call[] = [];
  let replaced = false;
  let failedAdd: string | null = null;
  let changed = false;
  let previewTried = false;
  let unremoved: string | null = null;
  const held: (Call & { offer: string })[] = [];
  const seen = new Map<string, ShownDish>();
  const overBudget = new Set<string>();
  const added = new Set<unknown>();
  /** Keyed by dish name, so a second try at one of them asks nothing twice. */
  const choices = new Map<string, Choice>();
  let preview: PreviewData | null = null;
  /** A preview that a later change in this same reply made out of date. */
  let lapsed = false;
  /** The cart the held calls were offered on. */
  let heldVersion: number | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  // An order or cart change was just offered, so "cancel it" may only mean that. Once the app
  // has changed things since, "cancel my order" is taken as meaning a real order again.
  const declining =
    !!previous &&
    !(previous.kind === "calls" && onlyCancels(previous.calls)) &&
    !(previous.stale && words(message).includes("order"));

  // A change offered with a preview, asked about again, still has that preview to come.
  const offeredWithPreview =
    previous?.kind === "calls" && previous.then_preview ? previous : null;
  let askedAgain = false;
  const wantsIt = () => previewWanted || askedAgain;
  const dontOrder = () => noOrder || (askedAgain && offeredWithPreview?.no_order === true);

  async function cartNow() {
    const cart = await getCart(ctx);
    return cart.ok ? cart.data : null;
  }

  async function cartLines() {
    return (await cartNow())?.items ?? [];
  }

  async function dishNamed(id: string) {
    const [row] = await ctx.db
      .select({ dish_id: dishes.id, name: dishes.name, restaurant_id: dishes.restaurantId })
      .from(dishes)
      .where(eq(dishes.id, id));
    return row ?? null;
  }

  /** Every dish name in the catalog, so a name inside a longer one isn't taken for it. */
  async function allNames() {
    const rows = await ctx.db.selectDistinct({ name: dishes.name }).from(dishes);
    return rows.map((row) => row.name);
  }

  /** Whether emptying the cart is what a swap in the message asks for. */
  async function swapsWholeCart() {
    if (!swap) return false;
    const lines = await cartLines();
    if (wholeCart(swap.out)) return true;
    return (
      lines.length === 1 && (pointsOnly(swap.out) || namesDish(swap.out, lines[0], lines))
    );
  }

  /** Whether a swap's replacement is already there, so the removal has nothing to wait for. */
  async function replacementInCart(removed: unknown) {
    if (!swap || swap.into.length === 0) return false;
    const lines = await cartLines();
    return lines.some(
      (line) => line.dish_id !== removed && namesDish(swap.into, line, lines),
    );
  }

  /**
   * What the user's words make of the model's pick (TW-03): another variant of the dish they
   * named is swapped for theirs, and two dishes under one name at two prices are asked about.
   * Null leaves the pick to be judged as it stands.
   */
  async function checkPick(dishId: string): Promise<Verdict> {
    const dish = await dishNamed(dishId);
    if (!dish) return null;
    const adds = clausesAsking(message, "add").filter((clause) => !saysSwap(clause));
    const saidIn = (clauses: string[][]) =>
      new Set(clauses.flatMap((clause) => [...variantsSaid(wanted(clause), dish.name)]));
    let asked = saidIn(swap && swap.into.length > 0 ? [swap.into] : adds);
    // "add idli, and fruit custard special": the second part has no verb of its own.
    if (asked.size === 0) asked = saidIn([words(message)]);
    if (asked.size === 0) return null;

    // Only dishes this user can have count.
    const menu = await getMenu(ctx, {
      restaurant_id: dish.restaurant_id,
      ...(diet && { diet }),
      exclude_allergens: avoid.slice(0, 20),
    });
    if (!menu.ok) return null;
    const family = menu.data.items.filter((item) => nameKey(item.name) === nameKey(dish.name));
    const variant = variantOf(dish.name);
    const nameOnly = asked.size === 1 && asked.has("");
    let targets = family.filter((item) => asked.has(variantOf(item.name)));
    // Where only variants of it are on the menu, the name alone fits the one picked.
    if (targets.length === 0 && nameOnly) {
      targets = family.filter((item) => variantOf(item.name) === variant);
    }
    if (targets.length === 0) return null;
    const mine = targets.filter((item) => variantOf(item.name) === variant);
    let pool = mine.length > 0 ? mine : targets;
    // Two variants were asked for, and this is neither.
    if (new Set(pool.map((item) => variantOf(item.name))).size > 1) return { kind: "unsure" };

    const prices = saysPrices(message);
    const priced = pool.filter((item) => prices.includes(item.price));
    if (priced.length > 0) pool = priced;
    else if (nameOnly || asked.has(variant)) {
      // The one already in the cart, or alone in the last list, is the one meant.
      const related = new Set(family.map((item) => item.dish_id));
      for (const list of [await cartLines(), shown]) {
        const known = list.filter((item) => related.has(item.dish_id));
        if (known.length === 1 && known[0].dish_id === dishId) return null;
      }
    }
    // One over the stated budget can't be added, so it is no choice.
    if (budget !== null) {
      const affordable = pool.filter((item) => item.price <= budget);
      if (affordable.length > 0) pool = affordable;
    }
    const fits = pool.some((item) => item.dish_id === dishId);
    if (new Set(pool.map((item) => item.price)).size === 1) {
      return fits ? null : { kind: "swap", dish_id: pool[0].dish_id, name: pool[0].name };
    }
    // Only a request to add is asked which. Anything else is offered as it stands.
    if (adds.length === 0 && !swap) return fits ? null : { kind: "unsure" };
    const byPrice = new Map(pool.map((item) => [item.price, item]));
    const options = [...byPrice.values()].sort((a, b) => a.price - b.price);
    return { kind: "ask", options, restaurant: menu.data.restaurant.name };
  }

  function whichOne({ options, restaurant, quantity }: Choice): string {
    const [first] = options;
    const prices = options.map((option) => `₹${option.price}`);
    const list = `${prices.slice(0, -1).join(", ")} or ${prices.at(-1)}`;
    const example =
      `add ${quantity > 1 ? `${quantity} ` : ""}${first.name} at ₹${first.price}` +
      (wantsIt() ? " and show the preview" : "");
    return (
      `${first.name} is ${list} at ${restaurant}, so I haven't added it. ` +
      `Which one? Say, for example, "${example}".`
    );
  }

  /** Whether the user's own message asked for exactly this change. */
  async function saidByUser(name: string, input: Input): Promise<boolean> {
    // Going ahead without allergen data is always asked about, never assumed.
    if (input.accept_unchecked_allergens) return false;
    if (name === "clear_cart") return asks("clear") || swapsWholeCart();
    if (name === "cancel_order") {
      // "Can you cancel an order?" is about the app, not about this user's order.
      const asked = clausesAsking(message, "cancel").some(
        (clause) =>
          namesNothing(clause) ||
          (clause.includes("order") && !/\b(?:a|an|any) order\b/.test(clause.join(" "))),
      );
      if (!asked) return false;
      if (message.includes(String(input.order_id))) return true;
      if (declining) return false;
      const found = await listOrders(ctx, { limit: 10 });
      const latest = found.ok ? found.data.orders.find((order) => order.can_cancel) : undefined;
      return latest?.order_id === input.order_id;
    }

    const lines = await cartLines();
    const dishId = String(input.dish_id);
    const quantity = (input.quantity as number | undefined) ?? 1;
    if (name === "add_to_cart") {
      const dish = await dishNamed(dishId);
      if (!dish) return false;
      const known = new Map([...shown, ...lines].map((known) => [known.dish_id, known]));
      const menu = await allNames();
      const prices = saysPrices(message);
      const atPrice = shown.filter((other) => prices.includes(other.price));
      // By name, by its place in the list the last reply gave, or as "the ₹124 one" in it.
      const named = (said: string[]) =>
        namesDish(said, dish, [...known.values()], menu) ||
        shown.some((other) => other.dish_id === dishId && other.nth === readOrdinal(said)) ||
        (atPrice.length === 1 &&
          atPrice[0].dish_id === dishId &&
          said.some((word) => ["one", "wala", "wali"].includes(word)));
      // In a swap only what goes in may be added, never what comes out.
      const asked =
        (swap !== null && named(swap.into)) ||
        clausesAsking(message, "add")
          .filter((clause) => !saysSwap(clause))
          .some(named);
      return asked && (quantity === 1 || saysQuantity(message, quantity, dish.name));
    }

    const line = lines.find((item) => item.dish_id === dishId);
    if (!line) return false;
    if (name === "remove_from_cart" || quantity === 0) {
      const asked = clausesAsking(message, "remove").some((clause) =>
        namesDish(clause, line, lines),
      );
      return (
        asked ||
        (swap !== null &&
          (namesDish(swap.out, line, lines) ||
            wholeCart(swap.out) ||
            (lines.length === 1 && pointsOnly(swap.out))))
      );
    }
    const pointed = clausesAsking(message, "update").some(
      (clause) => namesDish(clause, line, lines) || (lines.length === 1 && namesNothing(clause)),
    );
    const text = words(message).join(" ");
    const oneMore = /\b(?:one more|another|ek aur)\b/.test(text) && quantity === line.quantity + 1;
    const oneLess = /\bone less\b/.test(text) && quantity === line.quantity - 1;
    return pointed && (oneMore || oneLess || saysQuantity(message, quantity, line.name));
  }

  /** Tries the change and undoes it, so only a change that would go through is offered. */
  async function rehearse(call: Call, after: Call[] = held): Promise<ToolOutcome> {
    const calls = [...after, call];
    const results = await inTransaction(ctx, calls, requestId, budget, false);
    return results.at(-1)!.outcome;
  }

  /** The latest refusal, for a reply in which the model says nothing about it. */
  let lastRefusal: string | null = null;

  /** A refusal for the stated budget is also told to the user in the app's own words. */
  function refused(failure: ToolError): ToolError {
    if (budget !== null && failure.code === "OVER_BUDGET") overBudget.add(failure.error);
    else if (failure.code !== "INTERNAL") lastRefusal = failure.error;
    return failure;
  }

  async function hold(call: Call): Promise<object> {
    const cart = await cartNow();
    const before = cart?.items ?? [];
    let offered = call;
    let outcome = await rehearse(offered);
    if (!outcome.ok && outcome.failure.code === "UNCHECKED_ALLERGENS" && call.input.dish_id) {
      offered = { ...call, input: { ...call.input, accept_unchecked_allergens: true } };
      outcome = await rehearse(offered);
    }
    if (!outcome.ok) {
      if (call.tool === "add_to_cart") failedAdd = outcome.failure.error;
      return refused(outcome.failure);
    }
    const offer = offerFor(offered, outcome.data, before);
    if (held.length === 0) heldVersion = cart?.version;
    if (!held.some((other) => other.offer === offer)) held.push({ ...offered, offer });
    return {
      held: true,
      message: `Not done. The app is asking the user to confirm: ${offer}. Don't call it again.`,
    };
  }

  /** Holds a call, and with it any removal that was waiting for its replacement. */
  async function holdAll(call: Call): Promise<object> {
    const waiting = staged.splice(0);
    if (waiting.length === 0) return hold(call);
    const mark = held.length;
    for (const removal of waiting) await hold(removal);
    const moved = held.length;
    const result = await hold(call);
    // A removal is never offered alone because its replacement can't be added.
    if (call.tool === "add_to_cart" && held.length === moved) held.splice(mark);
    return result;
  }

  async function handle(tool: Tool, asked: Input): Promise<object> {
    let input = asked;
    // Whether or not the model passed them, this order's allergens are left out of what it sees,
    // and so is what a diet asked for in Hinglish rules out.
    if (["search_restaurants", "get_menu"].includes(tool.name)) {
      if (avoid.length > 0) {
        const passed = (asked.exclude_allergens as string[] | undefined) ?? [];
        input = { ...input, exclude_allergens: [...new Set([...avoid, ...passed])].slice(0, 20) };
      }
      if (diet) input = { ...input, diet: asked.diet === "jain" ? "jain" : diet };
    }
    if (tool.name === "preview_order") {
      if (held.length > 0 || staged.length > 0 || choices.size > 0) {
        // An attempt that is refused here ends earlier previews, like one the engine refuses.
        await ctx.db.transaction((tx) => voidPreviews(tx, ctx.user.id));
        const then = wantsIt() ? " The app will preview it after that." : "";
        const error =
          held.length > 0
            ? `The user has to confirm the change first.${then}`
            : choices.size > 0
              ? "The user has to say which dish first."
              : "Add the replacement first.";
        return { error, code: "CONFIRM_FIRST" };
      }
      // Only a preview that really runs counts, so a refused one is still made up for in settle.
      previewTried = true;
    }
    const changing = CHANGING.has(tool.name);
    const adding = tool.name === "add_to_cart";
    let unsure = false;
    /** The dish added in place of the model's pick. */
    let instead: string | null = null;
    if (adding && typeof input.dish_id === "string") {
      const found = await checkPick(input.dish_id);
      if (found?.kind === "ask") {
        const { options, restaurant } = found;
        const quantity = (input.quantity as number | undefined) ?? 1;
        choices.set(options[0].name, { options, restaurant, quantity });
        const message = "Not added. The app is asking the user which one. Don't call it again.";
        return { held: true, message };
      }
      if (found?.kind === "swap") {
        input = { ...input, dish_id: found.dish_id };
        instead = found.name;
      }
      unsure = found?.kind === "unsure";
    }
    askedAgain ||=
      changing &&
      !!offeredWithPreview?.calls.some(
        (call) => call.tool === tool.name && call.input.dish_id === input.dish_id,
      );
    // Once something is held, later changes wait with it, so they happen in order or not at all.
    // A second add of the same dish is asked about: the user asked once.
    const direct =
      !changing ||
      (!unsure &&
        held.length === 0 &&
        !(adding && added.has(input.dish_id)) &&
        (await saidByUser(tool.name, input)));
    const call = { tool: tool.name, input };
    if (!direct) return holdAll(call);

    const removal = changing && isRemoval(call);
    if (removal && substituting && !replaced && !(await replacementInCart(input.dish_id))) {
      const trial = await rehearse(call, staged);
      if (!trial.ok) return refused(trial.failure);
      staged.push(call);
      return {
        staged: true,
        message:
          "Not removed yet. It happens together with the replacement, so nothing is lost " +
          "if that is refused. Call add_to_cart now.",
      };
    }

    let outcome: ToolOutcome;
    /** The removals that ran in the same transaction as this add. */
    let withIt: Call[] = [];
    if (changing) {
      withIt = adding ? [...staged] : [];
      const results = await inTransaction(ctx, [...withIt, call], requestId, budget, true);
      outcome = results.at(-1)!.outcome;
    } else if (tool.name === "preview_order") {
      outcome = await previewWith(ctx, requestId, input, budget, cleared);
    } else {
      outcome = await runTool(tool, ctx, input, requestId);
    }
    if (!outcome.ok) {
      const unchecked = outcome.failure.code === "UNCHECKED_ALLERGENS";
      if (unchecked && changing) return holdAll(call);
      if (adding) failedAdd = outcome.failure.error;
      return refused(outcome.failure);
    }
    for (const dish of dishesIn(outcome.data)) seen.set(dish.dish_id, dish);
    if (adding) {
      added.add(input.dish_id);
      replaced = true;
      staged.splice(0, withIt.length);
    }
    if (changing && tool.name !== "cancel_order") changed = true;
    if (changing && tool.name !== "cancel_order" && preview) {
      preview = null;
      lapsed = true;
    }
    if (tool.name === "preview_order") {
      preview = outcome.data as unknown as PreviewData;
      lapsed = false;
    }
    if (!instead) return outcome.data;
    return { ...outcome.data, note: `The user asked for ${instead}, so that is what was added.` };
  }

  return {
    /** Never throws. Calls run one at a time, in the order the model made them. */
    call(tool: Tool, input: object): Promise<object> {
      const result = queue.then(() =>
        handle(tool, input as Input).catch((error) => {
          console.error(`[${requestId}] ${tool.name} ${describeError(error)}`);
          return internalError(requestId);
        }),
      );
      queue = result;
      return result;
    },

    /**
     * Ends the turn once the model is done. Returns the preview the app ran itself, when the
     * message asked for one after a change and the model never tried.
     */
    async settle(): Promise<{ input: object; outcome: ToolOutcome } | null> {
      await queue;
      if (staged.length > 0) {
        staged.length = 0;
        unremoved = "Nothing was removed, since no replacement was added.";
      }
      // Nor is a held removal offered alone when the add beside it was refused.
      const adding = held.some((call) => call.tool === "add_to_cart");
      if (failedAdd && !replaced && !adding) {
        const kept = held.filter((call) => !isRemoval(call));
        if (kept.length < held.length) unremoved = `Nothing was removed: ${failedAdd}`;
        held.splice(0, held.length, ...kept);
      }
      const open = held.length > 0 || choices.size > 0;
      if (!wantsIt() || previewTried || !changed || open) return null;
      const outcome = await previewWith(ctx, requestId, {}, budget, cleared);
      if (outcome.ok) {
        preview = outcome.data as unknown as PreviewData;
        lapsed = false;
      } else {
        refused(outcome.failure);
      }
      return { input: {}, outcome };
    },

    /** Whether the model should stop here: there is a question for the user. */
    get finished() {
      const waiting = held.some(
        (call) => call.tool !== "remove_from_cart" && call.tool !== "clear_cart",
      );
      return waiting || preview !== null || choices.size > 0;
    },

    /** What to remember: the offer a "yes" would accept, and the dishes the reply named. */
    memory(reply: string): Memory {
      // What was asked about, in order, so "the first one" and "the ₹124 one" both work.
      const options = [...choices.values()].flatMap((choice) => choice.options);
      const named =
        options.length > 0
          ? options.map(({ dish_id, name, price, restaurant_id }, nth) => ({
              ...{ dish_id, name, price, restaurant_id, nth },
            }))
          : namedIn(reply, [...seen.values()]);
      if (held.length > 0) {
        const calls = held.map(({ tool, input }) => ({ tool, input }));
        return {
          pending: {
            kind: "calls",
            calls,
            cart_version: heldVersion,
            ...(wantsIt() && !onlyCancels(calls) && { then_preview: true }),
            ...(wantsIt() && dontOrder() && !onlyCancels(calls) && { no_order: true }),
          },
          shown: named,
        };
      }
      // An order is not offered while part of the request is still unsettled.
      if (!preview || dontOrder() || choices.size > 0) return { pending: null, shown: named };
      const { confirmation_id, total } = preview;
      return {
        pending: { kind: "order", confirmation_id, total, asked_twice: false },
        shown: named,
      };
    },

    /** The question the app puts to the user, written from the calls themselves. */
    question(): string | null {
      const which = [...choices.values()].map(whichOne);
      if (held.length > 0) {
        const offers = held.map((call) => call.offer).join(", then ");
        const then = wantsIt() && !onlyCancels(held) ? ", and I'll show the preview" : "";
        const confirm = `${offers[0].toUpperCase()}${offers.slice(1)}? Reply yes${then}.`;
        return [...which, confirm].join(" ");
      }
      if (which.length > 0) return which.join(" ");
      if (preview) {
        return dontOrder() ? `${previewSummary(preview)} ${NOT_PLACED}` : previewQuestion(preview);
      }
      return lapsed
        ? 'The cart changed after that preview. Say "checkout" to see it again.'
        : null;
    },

    /** Why the latest call was refused, unless the notice already says it. */
    refusal(): string | null {
      return lastRefusal && !unremoved?.includes(lastRefusal) ? lastRefusal : null;
    },

    /** Whether this reply has already changed the cart. */
    get changed() {
      return changed;
    },

    /** What the app has to say itself: what wasn't removed, or what the budget stopped. */
    notice(said = ""): string | null {
      const notes: string[] = [];
      if (unremoved) notes.push(unremoved);
      if (overBudget.size > 0) {
        const how = 'To change it, say "budget" with the new amount, or "no budget".';
        notes.push(explainsBudget(said) ? how : `${[...overBudget].join(" ")} ${how}`);
      }
      return notes.join(" ") || null;
    },
  };
}
