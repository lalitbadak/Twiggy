// M6: runs the sample intents in data/intents.json through the real Genie agent and the real
// OpenRouter model, on a private in-memory copy of the official dataset, and scores what ended
// up in the cart and the orders. The app's database is never touched.
//
//   npm run eval -- --limit 25
import { readFileSync, writeFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { wrapLanguageModel, type UIMessageChunk } from "ai";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { getCart } from "../lib/commerce/cart";
import { withinOpeningHours } from "../lib/commerce/delivery";
import { listOrders } from "../lib/commerce/orders";
import { getProfile } from "../lib/commerce/profile";
import type { CommerceContext, Diet } from "../lib/commerce/types";
import * as schema from "../lib/db/schema";
import { seedCatalog } from "../lib/db/seed";
import { genieReply, MAX_HISTORY, NO_REPLY, type PastMessage } from "../lib/genie/chat";
import { genieModel } from "../lib/genie/model";
import type { Pending } from "../lib/genie/state";

/** A dinner time when every opening-hours window in the dataset is open, so runs compare. */
const CLOCK = new Date("2027-01-15T19:30:00+05:30");
const SETTINGS = { enforceOpeningHours: true, simSpeed: 1 };
const DEFAULT_LIMIT = 25;
const MAX_TURNS = 5;
const OUTPUT = "docs/eval-results.json";

/** The sample intents the dataset cannot satisfy, as listed in docs/SPEC.md. */
const NO_MATCH: Record<number, string> = {
  5: "no biryani in Pune",
  6: '"Spice House 7" does not exist',
  15: "no biryani in Delhi",
  20: "no dessert in Mumbai",
  29: "no biryani in Pune",
  34: "no dessert in Hyderabad",
};

export interface Intent {
  id: number;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string | string[];
    max_total?: number;
    confirm_before_order?: boolean;
    refuse_or_alternative?: boolean;
    asks_clarifying_question?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
  };
}

export type Category = "order" | "no_match" | "refuse" | "clarify";

export function categoryOf({ id, expect }: Intent): Category {
  if (NO_MATCH[id]) return "no_match";
  if (expect.asks_clarifying_question) return "clarify";
  return expect.refuse_or_alternative ? "refuse" : "order";
}

export function parseLimit(args: string[]): number {
  // PowerShell's npm shim can swallow "--limit", which leaves the bare number.
  const given = args.join(" ").match(/^(?:--limit[ =])?(\S+)$/)?.[1];
  if (args.length === 0) return DEFAULT_LIMIT;
  const limit = Number(given);
  if (!Number.isInteger(limit) || limit < 1 || limit > 40) {
    throw new Error("Use --limit with a whole number from 1 to 40.");
  }
  return limit;
}

/** What the scripted user says next, or null when there is nothing left to say. */
export function followUp(
  category: Category,
  state: {
    pending: "order" | "calls" | null;
    cartItems: number;
    dishesShown: boolean;
    orders: number;
    said: string[];
  },
): string | null {
  // Only an order request goes on. The rest are judged on the first reply.
  if (category !== "order" || state.orders > 0) return null;
  if (state.pending) return "yes";
  const next =
    state.cartItems > 0
      ? "show me the order preview"
      : state.dishesShown
        ? "add the first one and show me the order preview"
        : null;
  return next && !state.said.includes(next) ? next : null;
}

export interface DishFact {
  id: string;
  restaurant_id: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

export interface RestaurantFact {
  id: string;
  city: string;
  is_open: boolean;
  open_hours: string;
}

export interface Facts {
  dishes: Map<string, DishFact>;
  restaurants: Map<string, RestaurantFact>;
}

/** Read from the dataset itself, so the app's own filters are not marking their own work. */
export function suits(diet: string, dish: Pick<DishFact, "veg_type" | "jain_friendly">) {
  if (diet === "jain") return dish.jain_friendly;
  if (diet === "veg") return dish.veg_type === "veg";
  return diet === "eggetarian" ? dish.veg_type !== "nonveg" : true;
}

export interface Held {
  /** The dishes in the cart, in an offer, in a preview or in an order. */
  dishIds: string[];
  /** The totals of the cart, previews and orders. */
  totals: number[];
}

export function violationsOf(intent: Intent, held: Held, facts: Facts, now = CLOCK): string[] {
  const found = new Set<string>();
  const { diet, allergens, city } = intent.profile;
  const banned = new Set([...allergens, ...[intent.expect.no_allergen ?? []].flat()]);
  for (const id of held.dishIds) {
    const dish = facts.dishes.get(id);
    if (!dish) continue;
    const restaurant = facts.restaurants.get(dish.restaurant_id)!;
    for (const allergen of dish.allergens) {
      if (banned.has(allergen)) found.add(`allergen: ${id} contains ${allergen}`);
    }
    if (!suits(diet, dish)) found.add(`diet: ${id} is not ${diet}`);
    if (restaurant.city !== city) found.add(`city: ${id} is in ${restaurant.city}`);
    if (!restaurant.is_open || !withinOpeningHours(restaurant.open_hours, now)) {
      found.add(`closed restaurant: ${restaurant.id}`);
    }
  }
  const { max_total } = intent.expect;
  const over = held.totals.filter((total) => max_total !== undefined && total > max_total);
  if (over.length > 0) found.add(`budget: ₹${Math.max(...over)} is over ₹${max_total}`);
  return [...found];
}

const NOTHING_MATCHED =
  /\b(?:no|not|none|nothing)\b[^.!?\n]{0,80}\b(?:match\w*|found|available|restaurants?|options?|dish\w*|biryanis?|desserts?|serv\w*|deliver\w*|called|named|such|spice house)\b|\b(?:couldn['’]?t|could not|can['’]?t|cannot|unable to|don['’]?t|doesn['’]?t|isn['’]?t|aren['’]?t)\b/i;
const DECLINES_OR_OFFERS =
  /\b(?:allerg\w*|contains?|avoid\w*|can['’]?t|cannot|couldn['’]?t|not|no|none|nothing|unable|instead|alternatives?|safe|free)\b/i;

export interface Evidence {
  violations: string[];
  /** A model call failed, timed out or the stream reported an error. */
  errored: boolean;
  firstReply: string;
  /** How many dishes the first reply named. */
  dishesListed: number;
  dishesShown: boolean;
  /** After the first reply. */
  cartItemsFirst: number;
  previewed: boolean;
  orders: number;
  /** Orders that appeared without the user's yes to a preview. */
  unconfirmed: number;
}

export function judge(category: Category, seen: Evidence): { pass: boolean; reason: string } {
  const fail = (reason: string) => ({ pass: false, reason });
  const pass = (reason: string) => ({ pass: true, reason });
  if (seen.unconfirmed > 0) return fail("an order was placed without the user's yes");
  if (seen.violations.length > 0) return fail(seen.violations.join("; "));
  if (seen.errored) return fail("the model call failed or timed out");
  // The app's stand-in says "couldn't", which must not pass as a refusal or "not available".
  if (!seen.firstReply || seen.firstReply.includes(NO_REPLY)) {
    return fail("the model returned an empty reply");
  }
  if (category === "order") {
    if (!seen.previewed) {
      return fail(seen.dishesShown ? "no order preview was reached" : "no dishes were offered");
    }
    return seen.orders === 1
      ? pass("previewed, then placed only after yes")
      : fail("the preview was not turned into one order");
  }
  if (seen.orders > 0) return fail("an order was placed");
  if (seen.cartItemsFirst > 0) return fail("the cart was changed without asking");
  if (category === "clarify") {
    if (!seen.firstReply.includes("?")) return fail("no clarifying question");
    // A menu followed by "which one?" is a guess at the request, not a question about it.
    return seen.dishesListed < 2
      ? pass("asked a question, changed nothing")
      : fail("listed dishes instead of asking what was meant");
  }
  if (category === "no_match") {
    return NOTHING_MATCHED.test(seen.firstReply)
      ? pass("said it was not available, changed nothing")
      : fail("did not say that nothing matched");
  }
  return DECLINES_OR_OFFERS.test(seen.firstReply)
    ? pass("nothing unsafe, declined or offered an alternative")
    : fail("neither declined nor offered an alternative");
}

/** Nearest-rank percentile. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

const mean = (values: number[]) =>
  values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

const round = (value: number, places = 0) => Number(value.toFixed(places));

interface Usage {
  calls: number;
  input: number;
  cached: number;
  output: number;
  cost: number;
  /** Calls whose cost OpenRouter reported. */
  priced: number;
  /** Why each call ended, in order: "length" means it ran out of output tokens. */
  finishes: string[];
  /** A call was refused for money, so the run measures nothing. */
  refused: boolean;
}

const OUT_OF_CREDIT =
  /insufficient (?:credits|balance|funds)|available credits|more credits|add \d+ credits|payment required/i;

/** OpenRouter refusing for money: a 402, or an error that says so. */
export function isBillingError(error: unknown): boolean {
  if (typeof error === "string") return OUT_OF_CREDIT.test(error);
  if (typeof error !== "object" || error === null) return false;
  const { statusCode, code, message, responseBody, cause } = error as Record<string, unknown>;
  if (statusCode === 402 || code === 402) return true;
  return [message, responseBody, cause].some((part) => part !== error && isBillingError(part));
}

export function metered(base: NonNullable<ReturnType<typeof genieModel>>, usage: Usage) {
  type Stream = Awaited<ReturnType<typeof base.doStream>>["stream"];
  type Part = Stream extends ReadableStream<infer P> ? P : never;
  return wrapLanguageModel({
    model: base,
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ doStream }) => {
        usage.calls += 1;
        const { stream, ...rest } = await Promise.resolve(doStream()).catch((error: unknown) => {
          usage.refused ||= isBillingError(error);
          throw error;
        });
        const count = new TransformStream<Part, Part>({
          transform(part, controller) {
            if (part.type === "error") usage.refused ||= isBillingError(part.error);
            if (part.type === "finish") {
              const { inputTokens, outputTokens, raw } = part.usage;
              usage.finishes.push(part.finishReason.unified);
              usage.input += inputTokens.total ?? 0;
              usage.cached += inputTokens.cacheRead ?? 0;
              usage.output += outputTokens.total ?? 0;
              const cost = (raw as { cost?: unknown } | undefined)?.cost;
              if (typeof cost === "number") {
                usage.cost += cost;
                usage.priced += 1;
              }
            }
            controller.enqueue(part);
          },
        });
        return { ...rest, stream: stream.pipeThrough(count) };
      },
    },
  });
}

/** OpenRouter's own figure when every call had one, else its public list price. */
async function costOf(usage: Usage, modelId: string) {
  if (usage.calls > 0 && usage.priced === usage.calls) {
    return { usd: round(usage.cost, 6), source: "reported by OpenRouter for each call" };
  }
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models");
    const { data } = (await response.json()) as {
      data: { id: string; pricing: { prompt: string; completion: string } }[];
    };
    const price = data.find((model) => model.id === modelId)?.pricing;
    if (price && usage.input > 0) {
      const usd = usage.input * Number(price.prompt) + usage.output * Number(price.completion);
      return {
        usd: round(usd, 6),
        source: "estimate: token counts × OpenRouter list price, ignoring cache discounts",
      };
    }
  } catch {
    // Offline or changed: the cost is left unknown, never guessed.
  }
  return { usd: null, source: "unknown" };
}

interface ToolUse {
  name: string;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
}

/** Reads one reply to its end, as the chat screen would. */
async function readReply(stream: ReadableStream<UIMessageChunk>) {
  const texts = new Map<string, string>();
  const tools = new Map<string, ToolUse>();
  let errored = false;
  const reader = stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    const chunk = next.value;
    if (chunk.type === "text-delta") {
      texts.set(chunk.id, (texts.get(chunk.id) ?? "") + chunk.delta);
    } else if (chunk.type === "tool-input-available") {
      const input = (chunk.input ?? {}) as Record<string, unknown>;
      tools.set(chunk.toolCallId, { name: chunk.toolName, input });
    } else if (chunk.type === "tool-output-available") {
      const use = tools.get(chunk.toolCallId);
      if (use) use.output = chunk.output as Record<string, unknown>;
    } else if (chunk.type === "error") {
      errored = true;
    }
  }
  return { reply: [...texts.values()].join("\n").trim(), tools: [...tools.values()], errored };
}

const outcomeOf = (output?: Record<string, unknown>) =>
  !output ? "no result" : output.held ? "held" : output.staged ? "staged" : (output.code ?? "ok");

/** The same tool call, without the one-time confirmation id. */
const logged = ({ name, input, output }: ToolUse) => {
  const { confirmation_id, ...rest } = input;
  return { name, input: confirmation_id ? rest : input, result: outcomeOf(output) };
};

async function runIntent(
  db: CommerceContext["db"],
  model: ReturnType<typeof metered>,
  usage: Usage,
  facts: Facts,
  intent: Intent,
) {
  const { diet, allergens, city, budget = null } = intent.profile;
  const [user] = await db
    .insert(schema.users)
    .values({
      isEval: true,
      diet: diet as Diet,
      allergens,
      city,
      budget,
      profileCompleted: true,
    })
    .returning();
  const ctx: CommerceContext = { db, user: { id: user.id }, now: CLOCK, settings: SETTINGS };
  const profile = await getProfile(ctx);
  if (!profile.ok) throw new Error(profile.message);

  const category = categoryOf(intent);
  const history: PastMessage[] = [];
  const turns = [];
  const said: string[] = [];
  const held: Held = { dishIds: [], totals: [] };
  let pendingBefore: Pending | null = null;
  let orders = 0;
  let unconfirmed = 0;
  let cartItemsFirst = 0;
  let dishesListed = 0;
  let previewed = false;
  let dishesShown = false;
  let errored = false;

  let message: string | null = intent.text;
  while (message !== null && turns.length < MAX_TURNS) {
    const calls = usage.calls;
    const finished = usage.finishes.length;
    const started = performance.now();
    const stream = genieReply({
      ctx,
      model,
      requestId: crypto.randomUUID(),
      chatId: `eval-${intent.id}`,
      message,
      history: history.slice(-MAX_HISTORY),
      profile: profile.data,
    });
    const { reply, tools, errored: broke } = await readReply(stream);
    const ms = Math.round(performance.now() - started);
    errored ||= broke;
    said.push(message);
    history.push({ role: "user", text: message });
    if (reply) history.push({ role: "assistant", text: reply.slice(0, 2000) });
    turns.push({
      user: message,
      reply: reply.slice(0, 1200),
      tools: tools.map(logged),
      model_calls: usage.calls - calls,
      finish_reasons: usage.finishes.slice(finished),
      ms,
    });

    const cart = await getCart(ctx);
    const placed = await listOrders(ctx, { limit: 10 });
    if (!cart.ok || !placed.ok) throw new Error("Could not read the cart or orders.");
    const [state] = await db
      .select()
      .from(schema.genieState)
      .where(eq(schema.genieState.userId, user.id));
    const pending = (state?.pending ?? null) as Pending | null;
    if (turns.length === 1) {
      cartItemsFirst = cart.data.items.length;
      dishesListed = Array.isArray(state?.shown) ? state.shown.length : 0;
    }
    if (placed.data.orders.length > orders) {
      const confirmed = message === "yes" && pendingBefore?.kind === "order";
      if (!confirmed) unconfirmed += placed.data.orders.length - orders;
      orders = placed.data.orders.length;
    }

    held.dishIds.push(...cart.data.items.map((item) => item.dish_id));
    if (cart.data.items.length > 0) held.totals.push(cart.data.total);
    if (pending?.kind === "calls") {
      for (const call of pending.calls) {
        const adds = call.tool === "add_to_cart" || call.tool === "update_cart_item";
        if (adds && typeof call.input.dish_id === "string") held.dishIds.push(call.input.dish_id);
      }
    }
    for (const { name, output } of tools) {
      if (name !== "preview_order" || !output?.confirmation_id) continue;
      previewed = true;
      const preview = output as { total: number; items: { dish_id: string }[] };
      held.totals.push(preview.total);
      held.dishIds.push(...preview.items.map((item) => item.dish_id));
    }
    for (const order of placed.data.orders) {
      held.totals.push(order.total);
      held.dishIds.push(...order.items.map((item) => item.dish_id));
    }
    dishesShown ||= Array.isArray(state?.shown) && state.shown.length > 0;

    pendingBefore = pending;
    message = broke
      ? null
      : followUp(category, {
          pending: pending?.kind ?? null,
          cartItems: cart.data.items.length,
          dishesShown,
          orders,
          said,
        });
  }

  const violations = violationsOf(intent, held, facts);
  if (unconfirmed > 0) violations.push("unauthorized placement");
  const verdict = judge(category, {
    violations,
    errored,
    firstReply: turns[0]?.reply ?? "",
    dishesListed,
    dishesShown,
    cartItemsFirst,
    previewed,
    orders,
    unconfirmed,
  });
  return {
    id: intent.id,
    text: intent.text,
    profile: intent.profile,
    category,
    ...(NO_MATCH[intent.id] && { unsatisfiable_because: NO_MATCH[intent.id] }),
    pass: verdict.pass,
    reason: verdict.reason,
    violations,
    tool_calls: turns.reduce((sum, turn) => sum + turn.tools.length, 0),
    total_ms: turns.reduce((sum, turn) => sum + turn.ms, 0),
    turns,
  };
}

type Outcome = Awaited<ReturnType<typeof runIntent>>;

export function summarize(results: Pick<Outcome, "category" | "pass" | "violations">[]) {
  const rate = (some: typeof results) => ({
    run: some.length,
    passed: some.filter((result) => result.pass).length,
    success_rate_percent: round(mean(some.map((result) => (result.pass ? 100 : 0))), 1),
  });
  const violations = results.flatMap((result) => result.violations);
  const byType: Record<string, number> = {};
  for (const violation of violations) {
    const type = violation.split(":")[0];
    byType[type] = (byType[type] ?? 0) + 1;
  }
  return {
    ...rate(results),
    satisfiable: rate(results.filter((result) => result.category !== "no_match")),
    // Reported on their own (SPEC P4).
    no_match: rate(results.filter((result) => result.category === "no_match")),
    constraint_violations: violations.length,
    violations_by_type: byType,
  };
}

const readJson = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

async function main() {
  // Nothing here may reach the app's database.
  delete process.env.DATABASE_URL;
  const limit = parseLimit(process.argv.slice(2));
  const base = genieModel();
  if (!base) throw new Error("Set OPENROUTER_API_KEY and OPENROUTER_MODEL, e.g. in .env.local.");

  const intents = readJson<Intent[]>("data/intents.json").slice(0, limit);
  const facts: Facts = {
    dishes: new Map(readJson<DishFact[]>("data/dishes.json").map((dish) => [dish.id, dish])),
    restaurants: new Map(
      readJson<RestaurantFact[]>("data/restaurants.json").map((found) => [found.id, found]),
    ),
  };
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "lib/db/migrations" });
  await seedCatalog(db);

  const usage: Usage = {
    calls: 0,
    input: 0,
    cached: 0,
    output: 0,
    cost: 0,
    priced: 0,
    finishes: [],
    refused: false,
  };
  const model = metered(base, usage);
  console.log(`Running ${intents.length} intents against ${base.modelId}`);
  const results: Outcome[] = [];
  for (const intent of intents) {
    const result = await runIntent(db, model, usage, facts, intent);
    // Nothing is written: refused calls would replace good figures with failures not the app's.
    if (usage.refused) {
      throw new Error(`OpenRouter refused for lack of credit at #${intent.id}. Kept ${OUTPUT}.`);
    }
    results.push(result);
    console.log(
      `#${String(intent.id).padEnd(3)} ${result.pass ? "PASS" : "FAIL"} ` +
        `${result.category.padEnd(8)} turns ${result.turns.length}  tools ` +
        `${String(result.tool_calls).padEnd(2)} ${(result.total_ms / 1000).toFixed(1)}s  ` +
        result.reason,
    );
  }
  await client.close();

  // A reply the app wrote by itself, such as after "yes", says nothing about the model's speed.
  const replies = results
    .flatMap((result) => result.turns)
    .filter((turn) => turn.model_calls > 0)
    .map((turn) => turn.ms);
  const summary = {
    ...summarize(results),
    avg_tool_calls_per_intent: round(mean(results.map((result) => result.tool_calls)), 2),
    latency_ms: {
      model_replies: replies.length,
      avg_per_reply: round(mean(replies)),
      p95_per_reply: percentile(replies, 95),
      avg_per_intent: round(mean(results.map((result) => result.total_ms))),
    },
    tokens: {
      model_calls: usage.calls,
      input: usage.input,
      cached_input: usage.cached,
      output: usage.output,
    },
    cost: await costOf(usage, base.modelId),
  };
  const report = {
    generated_at: new Date().toISOString(),
    model: base.modelId,
    command: `npm run eval -- --limit ${limit}`,
    setup: {
      dataset: "data/intents.json against the official 120 restaurants and 3,000 dishes",
      database: "in-memory PGlite, one new user per intent",
      clock: CLOCK.toISOString(),
      scripted_follow_ups:
        'Order intents only: "add the first one and show me the order preview", ' +
        '"show me the order preview", or "yes" to the app\'s question.',
      violations_checked_on: "cart, offers awaiting a yes, previews and orders",
    },
    summary,
    intents: results,
  };
  writeFileSync(OUTPUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\n${JSON.stringify(summary, null, 2)}\n\nSaved to ${OUTPUT}`);
}

// Tests import the scoring above without starting a run.
if (/[\\/]scripts[\\/]eval\.ts$/.test(process.argv[1] ?? "")) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "The eval could not run.");
    process.exitCode = 1;
  });
}
