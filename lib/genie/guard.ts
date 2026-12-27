// The Zero-Action guard (P30). The model may ask for any change; this decides whether the user
// did. If they did, it runs. If not, it is held until their next "yes". place_order is never
// offered to the model at all: only the server calls it, after that yes.
import { eq } from "drizzle-orm";
import { getCart, lockCart, setOrderAllergens, type CartView } from "../commerce/cart";
import { listOrders, type OrderView, type PreviewData } from "../commerce/orders";
import type { CommerceContext } from "../commerce/types";
import { dishes } from "../db/schema";
import { TOOLS, type Tool } from "../tools/definitions";
import { internalError, runTool, type ToolError, type ToolOutcome } from "../tools/run";
import { describeError } from "../api/respond";
import {
  clausesAsking,
  namesDish,
  namesNothing,
  saysName,
  saysQuantity,
  words,
  type KnownDish,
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

const toolNamed = (name: string) => TOOLS.find((tool) => tool.name === name)!;

type Input = Record<string, unknown>;

/** Thrown to undo a transaction. */
class Rollback extends Error {}

/**
 * Runs one call. A change that raises the cart above the stated budget is reported as refused,
 * so the caller's transaction has to undo it (P35).
 */
async function runCapped(
  ctx: CommerceContext,
  call: Call,
  requestId: string,
  budget: number | null,
): Promise<ToolOutcome> {
  const tool = toolNamed(call.tool);
  const raises = call.tool === "add_to_cart" || call.tool === "update_cart_item";
  if (budget === null || !raises) return runTool(tool, ctx, call.input, requestId);

  const before = await getCart(ctx);
  const outcome = await runTool(tool, ctx, call.input, requestId);
  if (!outcome.ok) return outcome;
  const { total, items } = outcome.data as unknown as CartView;
  // Lowering a cart that is already over is always allowed.
  if (total <= budget || (before.ok && total <= before.data.total)) return outcome;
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
 * `ready` runs first, inside it, and can stop the lot. `keep` holds the allergies the user named
 * with this request: a cart cleared on the way must not drop them.
 */
async function inTransaction(
  ctx: CommerceContext,
  calls: Call[],
  requestId: string,
  budget: number | null,
  commit: boolean,
  ready?: (tx: CommerceContext["db"]) => Promise<boolean>,
  keep: string[] = [],
) {
  const results: { call: Call; outcome: ToolOutcome }[] = [];
  try {
    await ctx.db.transaction(async (tx) => {
      if (ready && !(await ready(tx))) throw new Rollback();
      for (const call of calls) {
        const outcome = await runCapped({ ...ctx, db: tx }, call, requestId, budget);
        results.push({ call, outcome });
        if (!outcome.ok) throw new Rollback();
        if (call.tool === "clear_cart" && keep.length > 0) {
          await setOrderAllergens({ ...ctx, db: tx }, { add: keep, lift: [] });
        }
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
  keep?: string[],
) {
  let moved = false;
  const unmoved = async (tx: CommerceContext["db"]) => {
    moved = version !== undefined && (await lockCart(tx, ctx.user.id)).version !== version;
    return !moved;
  };
  const results = await inTransaction(ctx, calls, requestId, budget, true, unmoved, keep);
  return moved ? null : results;
}

/** An offer that could change nothing but an order's cancellation, whatever the cart holds. */
export const onlyCancels = (calls: Call[]) => calls.every((c) => c.tool === "cancel_order");

/** The words for a held call, from the cart or order as it would then be. */
function offerFor(
  call: Call,
  after: object,
  before: CartView["items"],
  ending: string[],
): string {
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
      const count = `${before.length} ${before.length === 1 ? "item" : "items"}`;
      const ends = ending.length > 0 ? ` and stop avoiding ${ending.join(", ")} for this order` : "";
      return `empty the cart (${count})${ends}`;
    }
    default: {
      const order = after as OrderView;
      return `cancel the ₹${order.total} order from ${order.restaurant.name}`;
    }
  }
}

/** What happened, in the app's words, after a "yes". */
export function doneText(results: { call: Call; outcome: ToolOutcome }[]): string {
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
  if (results.some(({ call }) => call.tool === "add_to_cart")) {
    sentences.push('Say "checkout" to see the order preview.');
  }
  return sentences.join(" ");
}

function previewQuestion(preview: PreviewData): string {
  const items = preview.items.map((item) => `${item.quantity} × ${item.name}`).join(", ");
  const to = preview.delivery_address ?? "your city's default delivery point";
  // The engine's large-order warning is written for MCP clients, so it is replaced here.
  const notes = preview.warnings.filter((warning) => !warning.includes("confirm_large_order"));
  if (preview.requires_large_order_confirmation) {
    notes.unshift("It is above ₹2,000, so I will ask you twice.");
  }
  return [
    `Place this order from ${preview.restaurant.name}: ${items}, ₹${preview.total}, about ` +
      `${preview.eta_minutes} minutes, to ${to}?`,
    ...notes,
    "Reply yes.",
  ].join(" ");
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
  /** Those this message named. */
  keep?: string[];
  /** Those that clearing the cart would stop avoiding. */
  ending?: string[];
}) {
  const { ctx, requestId, message, shown, budget, cleared = false, previous } = options;
  const { avoid = [], keep = [], ending = [] } = options;
  let emptied = false;
  const held: (Call & { offer: string })[] = [];
  const seen = new Map<string, ShownDish>();
  const overBudget = new Set<string>();
  const added = new Set<unknown>();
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

  async function cartNow() {
    const cart = await getCart(ctx);
    return cart.ok ? cart.data : null;
  }

  async function cartLines() {
    return (await cartNow())?.items ?? [];
  }

  async function dishNamed(id: string): Promise<KnownDish | null> {
    const [row] = await ctx.db
      .select({ dish_id: dishes.id, name: dishes.name })
      .from(dishes)
      .where(eq(dishes.id, id));
    return row ?? null;
  }

  /** Every dish name in the catalog, so a name inside a longer one isn't taken for it. */
  async function allNames() {
    const rows = await ctx.db.selectDistinct({ name: dishes.name }).from(dishes);
    return rows.map((row) => row.name);
  }

  /** Whether the user's own message asked for exactly this change. */
  async function saidByUser(name: string, input: Input): Promise<boolean> {
    // Going ahead without allergen data is always asked about, never assumed.
    if (input.accept_unchecked_allergens) return false;
    if (name === "clear_cart") return clausesAsking(message, "clear").length > 0;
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
      return (
        clausesAsking(message, "add").some((clause) =>
          namesDish(clause, dish, [...known.values()], menu),
        ) &&
        (quantity === 1 || saysQuantity(message, quantity, dish.name))
      );
    }

    const line = lines.find((item) => item.dish_id === dishId);
    if (!line) return false;
    if (name === "remove_from_cart" || quantity === 0) {
      return clausesAsking(message, "remove").some((clause) => namesDish(clause, line, lines));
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
  async function rehearse(call: Call): Promise<ToolOutcome> {
    const calls = [...held, call];
    const results = await inTransaction(ctx, calls, requestId, budget, false, undefined, keep);
    return results.at(-1)!.outcome;
  }

  /** A refusal for the stated budget is also told to the user in the app's own words. */
  function refused(failure: ToolError): ToolError {
    if (budget !== null && failure.code === "OVER_BUDGET") overBudget.add(failure.error);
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
    if (!outcome.ok) return refused(outcome.failure);
    const offer = offerFor(offered, outcome.data, before, ending);
    if (held.length === 0) heldVersion = cart?.version;
    if (!held.some((other) => other.offer === offer)) held.push({ ...offered, offer });
    return {
      held: true,
      message: `Not done. The app is asking the user to confirm: ${offer}. Don't call it again.`,
    };
  }

  async function handle(tool: Tool, asked: Input): Promise<object> {
    let input = asked;
    // Whether or not the model passed them, this order's allergens are left out of what it sees.
    if (avoid.length > 0 && ["search_restaurants", "get_menu"].includes(tool.name)) {
      const passed = (asked.exclude_allergens as string[] | undefined) ?? [];
      input = { ...asked, exclude_allergens: [...new Set([...avoid, ...passed])].slice(0, 20) };
    }
    if (tool.name === "preview_order" && held.length > 0) {
      return { error: "The user has to confirm the change first.", code: "CONFIRM_FIRST" };
    }
    const changing = CHANGING.has(tool.name);
    const adding = tool.name === "add_to_cart";
    // Once something is held, later changes wait with it, so they happen in order or not at all.
    // A second add of the same dish is asked about: the user asked once.
    const direct =
      !changing ||
      (held.length === 0 &&
        !(adding && added.has(input.dish_id)) &&
        (await saidByUser(tool.name, input)));
    if (!direct) return hold({ tool: tool.name, input });

    let outcome: ToolOutcome;
    if (changing) {
      const call = { tool: tool.name, input };
      [{ outcome }] = await inTransaction(ctx, [call], requestId, budget, true, undefined, keep);
    } else if (tool.name === "preview_order" && budget !== null) {
      // The stated budget is passed whether or not the model did, and never a looser one.
      const cap = Math.min((input.budget as number | undefined) ?? budget, budget);
      outcome = await runTool(tool, ctx, { ...input, budget: cap }, requestId);
    } else if (tool.name === "preview_order" && cleared) {
      // The model may still be passing the budget the user has just dropped.
      const rest = { ...input };
      delete rest.budget;
      outcome = await runTool(tool, ctx, rest, requestId);
    } else {
      outcome = await runTool(tool, ctx, input, requestId);
    }
    if (!outcome.ok) {
      const unchecked = outcome.failure.code === "UNCHECKED_ALLERGENS";
      return unchecked && changing
        ? hold({ tool: tool.name, input })
        : refused(outcome.failure);
    }
    for (const dish of dishesIn(outcome.data)) seen.set(dish.dish_id, dish);
    if (adding) added.add(input.dish_id);
    if (tool.name === "clear_cart") emptied = true;
    if (changing && tool.name !== "cancel_order" && preview) {
      preview = null;
      lapsed = true;
    }
    if (tool.name === "preview_order") {
      preview = outcome.data as unknown as PreviewData;
      lapsed = false;
    }
    return outcome.data;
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

    /** Whether the model should stop here: there is a question for the user. */
    get finished() {
      const waiting = held.some(
        (call) => call.tool !== "remove_from_cart" && call.tool !== "clear_cart",
      );
      return waiting || preview !== null;
    },

    /** What to remember: the offer a "yes" would accept, and the dishes the reply named. */
    memory(reply: string): Memory {
      const said = words(reply);
      const named = [...seen.values()].filter((dish) => saysName(said, dish.name)).slice(0, 10);
      if (held.length > 0) {
        const calls = held.map(({ tool, input }) => ({ tool, input }));
        return {
          pending: {
            kind: "calls",
            calls,
            cart_version: heldVersion,
            ...(keep.length > 0 && { keep }),
          },
          shown: named,
        };
      }
      if (!preview) return { pending: null, shown: named };
      const { confirmation_id, total } = preview;
      return {
        pending: { kind: "order", confirmation_id, total, asked_twice: false },
        shown: named,
      };
    },

    /** The question the app puts to the user, written from the calls themselves. */
    question(): string | null {
      if (held.length > 0) {
        const offers = held.map((call) => call.offer).join(", then ");
        return `${offers[0].toUpperCase()}${offers.slice(1)}? Reply yes.`;
      }
      if (preview) return previewQuestion(preview);
      return lapsed
        ? 'The cart changed after that preview. Say "checkout" to see it again.'
        : null;
    },

    /** What the app has to say itself: an allergy rule that ended, or what the budget stopped. */
    notice(said = ""): string | null {
      const notes: string[] = [];
      if (emptied && ending.length > 0) {
        notes.push(`With the cart emptied, I've stopped avoiding ${ending.join(", ")}.`);
      }
      if (overBudget.size > 0) {
        const how = 'To change it, say "budget" with the new amount, or "no budget".';
        notes.push(explainsBudget(said) ? how : `${[...overBudget].join(" ")} ${how}`);
      }
      return notes.join(" ") || null;
    },
  };
}
