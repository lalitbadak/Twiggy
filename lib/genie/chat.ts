// One Genie reply, as a UI message stream. A "yes" to an offer is carried out here without
// asking the model. Anything else goes to the model, whose tool calls pass through the guard.
import {
  createUIMessageStream,
  isStepCount,
  streamText,
  tool,
  toUIMessageStream,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
  type UIMessageStreamWriter,
} from "ai";
import { describeError } from "../api/respond";
import { isKnownAllergen } from "../commerce/allergens";
import { orderAllergens, setOrderAllergens } from "../commerce/cart";
import { LARGE_ORDER_RUPEES, type PreviewData } from "../commerce/orders";
import type { ProfileData } from "../commerce/profile";
import type { CommerceContext } from "../commerce/types";
import type { ToolOutcome } from "../tools/run";
import {
  applyCalls,
  CHANGING,
  createTurn,
  doneText,
  MODEL_TOOLS,
  NOT_PLACED,
  onlyCancels,
  previewQuestion,
  previewSummary,
  previewWith,
} from "./guard";
import {
  classify,
  failureText,
  logTurn,
  retryingOnce,
  SORRY,
  type Category,
  type TurnLog,
} from "./failure";
import {
  asksRestrictionChange,
  mayLift,
  previewOnly,
  readAllergies,
  readApproval,
  words,
  type Approval,
} from "./intent";
import { cartLine, liveNote, readLive, type Live } from "./live";
import { instructions, LAST_STEP, NO_MORE_SEARCHES } from "./prompt";
import { saveMemory, takeMemory, type Pending, type ShownDish, type Taken } from "./state";

export const MAX_STEPS = 6;
/** Searches that may find nothing in one reply before the search tool is withdrawn. */
export const MAX_EMPTY_SEARCHES = 2;
export const MAX_HISTORY = 20;
const TIMEOUT_MS = 45_000;
export const MAX_OUTPUT_TOKENS = 1500;

const CUT_OFF =
  "My last reply was cut off, so I did not act on that yes. Please ask me again.";
const MOVED = "Nothing was changed. Your cart or profile changed after I asked.";
/** Shown when a turn would otherwise say nothing, as when the step limit ends on a tool call. */
export const NO_REPLY =
  "I couldn't finish that answer. Check your cart and orders for anything that changed, or " +
  "ask me for something more specific.";

/** A search's answer with no restaurant in it. No other tool's answer has this count. */
const foundNothing = (output: unknown) =>
  (output as { total_restaurants?: number } | null)?.total_restaurants === 0;

/** A tool call written out as words, which a model may do on a step that lacks a tool. */
const CALL_AS_TEXT = new RegExp(
  `\\b(?:${MODEL_TOOLS.map((definition) => definition.name).join("|")})\\s*\\(`,
);

/** How a provider's tool call looks when it arrives as text instead of as a call. */
const MARKUP = [
  ...["<｜", "</｜", "<|", "<tool_call", "</tool_call"],
  ...["<function_calls", "</function_calls"],
];

/**
 * What of the text so far can be shown. The end is held back while it could still be the start
 * of a tool call, since a marker can be split between two chunks.
 */
function screen(text: string): { clear: string; held: string; leaked: boolean } {
  const found = MARKUP.map((mark) => text.indexOf(mark)).filter((at) => at >= 0);
  if (found.length > 0) {
    return { clear: text.slice(0, Math.min(...found)), held: "", leaked: true };
  }
  // Every marker starts with its only "<", so only the last one can begin a partial marker.
  const last = text.lastIndexOf("<");
  const partial = last >= 0 && MARKUP.some((mark) => mark.startsWith(text.slice(last)));
  const from = partial ? last : text.length;
  return { clear: text.slice(0, from), held: text.slice(from), leaked: false };
}

/** Words about what the model is about to do, which tell the user nothing. */
const NARRATION =
  /^\s*(?:(?:sure|okay|ok|great|alright|got it|first|now|next|one moment)[,!.:]?\s+)*(?:(?:let me|let us|let['’]?s|i['’]?ll|i will|i am going to|i['’]?m going to)\s+(?:(?:first|now|quickly|just|also|go ahead and)\s+)*(?:search|check|look|find|browse|fetch|pull up|see|view|get|verify)\b(?!\s+(?:know|back))[^₹\d?]*?|(?:searching|checking|looking|fetching)\b[^₹\d?.!]*(?:\.\.\.|…))[.!:…]*\s*$/i;

/** After the end of a sentence or a line, where another one starts. */
const SENTENCE_END = /(?<=[.!?…:]\s|\n)(?=\S)/;

/** Reads that answer the same until something is changed. */
const READS = new Set(["search_restaurants", "get_menu", "get_profile", "view_cart"]);
const REPEATED = {
  repeated: true,
  note: "Same call as before and nothing has changed. Use that result; don't call it again.",
};

/** A call's name and arguments, so that two that ask the same thing read the same. */
function readKey(name: string, input: object): string {
  const same = Object.entries(input)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      if (Array.isArray(value)) return [key, [...value].map(String).sort()];
      const text = typeof value === "string" && ["query", "cuisine", "city"].includes(key);
      return [key, text ? (value as string).trim().toLowerCase() : value];
    })
    .sort(([a], [b]) => String(a).localeCompare(String(b)));
  return `${name} ${JSON.stringify(same)}`;
}

/** Fields that say nothing when empty. No dish or order field is among them. */
const EMPTY_SAYS_NOTHING = new Set([
  ...["unchecked_allergens", "unavailable", "warnings", "no_match", "order_allergens"],
  ...["cancelled_at", "eta_minutes"],
]);

/**
 * A tool's answer as the model reads it, without what is empty or already said above it: each
 * dish repeats the id of the restaurant it is listed under. The screen still gets all of it.
 */
function lean(value: unknown, restaurantId?: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => lean(entry, restaurantId));
  if (typeof value !== "object" || value === null) return value;
  const { restaurant, restaurant_id } = value as {
    restaurant?: { restaurant_id?: unknown };
    restaurant_id?: unknown;
  };
  const listed = "dishes" in value ? restaurant_id : (restaurant?.restaurant_id ?? restaurantId);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, entry]) => {
        if (key === "restaurant_id" && "dish_id" in value) return entry !== restaurantId;
        if (!EMPTY_SAYS_NOTHING.has(key)) return true;
        return entry !== null && !(Array.isArray(entry) && entry.length === 0);
      })
      .map(([key, entry]) => [key, lean(entry, key === "restaurant" ? undefined : listed)]),
  );
}

export interface PastMessage {
  role: "user" | "assistant";
  text: string;
}

interface ReplyOptions {
  ctx: CommerceContext;
  model: LanguageModel;
  requestId: string;
  chatId: string;
  message: string;
  history: PastMessage[];
  profile: ProfileData;
  /** The browser says the last reply never reached the user in full. */
  interrupted?: boolean;
  /** Aborts when the browser goes away. */
  signal?: AbortSignal;
}

function say(writer: UIMessageStreamWriter, text: string) {
  const id = crypto.randomUUID();
  writer.write({ type: "text-start", id });
  writer.write({ type: "text-delta", id, delta: text });
  writer.write({ type: "text-end", id });
}

/** A tool call the app made itself, for the screen. */
function show(
  writer: UIMessageStreamWriter,
  toolName: string,
  input: unknown,
  outcome: ToolOutcome,
) {
  const toolCallId = crypto.randomUUID();
  writer.write({ type: "tool-input-available", toolCallId, toolName, input });
  writer.write({
    type: "tool-output-available",
    toolCallId,
    output: outcome.ok ? outcome.data : outcome.failure,
  });
}

/** The history, with the ids of the dishes the last reply named so "the second one" works. */
function modelMessages({ history, message }: ReplyOptions, shown: ShownDish[]): ModelMessage[] {
  const past = history.slice(-MAX_HISTORY);
  const last = past.findLastIndex((entry) => entry.role === "assistant");
  const ids = shown
    .map((dish) => {
      const at = dish.restaurant_id ? ` at ${dish.restaurant_id}` : "";
      return `${dish.dish_id} "${dish.name}" ₹${dish.price}${at}`;
    })
    .join("; ");
  return [
    ...past.map(({ role, text }, i) => ({
      role,
      content: i === last && ids ? `${text}\n[Dishes named above: ${ids}]` : text,
    })),
    { role: "user" as const, content: message },
  ];
}

const movedReply = (live: Live | null) => [MOVED, cartLine(live)].filter(Boolean).join(" ");

/** Why a "yes" can no longer be acted on, in the app's words. Null if it still can be. */
function whyVoid(offer: Pending, offeredAt: Date | null, live: Live | null): string | null {
  if (!offer.stale) return null;
  if (offer.kind === "calls") return onlyCancels(offer.calls) ? null : movedReply(live);
  if (live && live.cart.items.length === 0) {
    const latest = live.orders[0];
    if (latest && offeredAt && new Date(latest.placed_at) >= offeredAt) {
      return (
        `A ₹${latest.total} order from ${latest.restaurant.name} was already placed after ` +
        "that preview, so I did not place another one."
      );
    }
    return "Your cart is empty now, so there is nothing to place.";
  }
  return (
    "Your cart or profile changed after that preview, so I did not place it. " +
    'Say "checkout" for a new preview.'
  );
}

async function acceptOffer(
  writer: UIMessageStreamWriter,
  options: ReplyOptions,
  offer: Pending,
  approval: Approval,
  budget: number | null,
  live: Live | null,
) {
  const { ctx, requestId } = options;
  if (offer.kind === "order" && approval.noOrder) return say(writer, NOT_PLACED);
  const large = offer.kind === "order" && offer.total > LARGE_ORDER_RUPEES;
  if (offer.kind === "order" && large && !offer.asked_twice) {
    const pending = { ...offer, asked_twice: true };
    await saveMemory(ctx.db, ctx.user.id, requestId, { pending, shown: [] });
    say(writer, `This order is ₹${offer.total}, above ₹2,000. Reply yes once more to place it.`);
    return;
  }

  const calls =
    offer.kind === "calls"
      ? offer.calls
      : [
          {
            tool: "place_order",
            input: { confirmation_id: offer.confirmation_id, confirm_large_order: large },
          },
        ];
  // place_order checks the cart itself. Held calls are checked against the cart they were
  // offered on, which may have changed while that reply was still streaming.
  const version =
    offer.kind === "calls" && !onlyCancels(offer.calls) ? offer.cart_version : undefined;
  const results = await applyCalls(ctx, calls, requestId, budget, version);
  if (!results) return say(writer, movedReply(live));
  const failed = results.find((result) => !result.outcome.ok);
  // Show only what stands: after a failure the earlier calls were rolled back.
  for (const { call, outcome } of failed ? [failed] : results) {
    show(writer, call.tool, call.input, outcome);
  }
  if (failed && !failed.outcome.ok) {
    return say(writer, `Nothing was changed. ${failed.outcome.failure.error}`);
  }

  // The preview the request asked for follows its change, and stops there.
  const follow = offer.kind === "calls" && (offer.then_preview || approval.preview);
  // "Don't order", said now, or with the request unless this yes speaks of ordering.
  const unasked = words(options.message).every((word) => word !== "place" && word !== "order");
  const quiet =
    approval.noOrder || (offer.kind === "calls" && offer.no_order === true && unasked);
  const notes = [doneText(results, follow)];
  if (follow) {
    // Going ahead without allergen data was part of the yes.
    const unchecked = calls.some((call) => "accept_unchecked_allergens" in call.input);
    const input = unchecked ? { accept_unchecked_allergens: true } : {};
    const outcome = await previewWith(ctx, requestId, input, budget);
    show(writer, "preview_order", input, outcome);
    if (!outcome.ok) {
      notes.push(outcome.failure.error);
    } else if (quiet) {
      // Shown, but nothing is offered, so a later "yes" places nothing.
      notes.push(previewSummary(outcome.data as unknown as PreviewData));
    } else {
      const preview = outcome.data as unknown as PreviewData;
      const { confirmation_id, total } = preview;
      const pending = { kind: "order" as const, confirmation_id, total, asked_twice: false };
      await saveMemory(ctx.db, ctx.user.id, requestId, { pending, shown: [] });
      notes.push(previewQuestion(preview));
    }
  }
  if (quiet) notes.push(NOT_PLACED);
  say(writer, notes.join(" "));
}

type Output = { held?: boolean; code?: string } | null;

const listed = (words: string[]) => words.map((word) => word.replace("_", " ")).join(", ");

/** What the message changed about what may be ordered. */
interface Heard {
  added: string[];
  lifted: string[];
  /** It asked to change what is avoided, and nothing changed. */
  unchanged: boolean;
  /** It asked to lift everything, with more words than a reset. */
  kept: boolean;
}

/**
 * Shows the preview that is all the message asks for, without the model. False where words with
 * no allergen data have to be asked about first, which the model does.
 */
async function showPreview(
  writer: UIMessageStreamWriter,
  { ctx, requestId }: ReplyOptions,
  { budget, cleared, shown }: Taken,
): Promise<boolean> {
  const started = Date.now();
  const outcome = await previewWith(ctx, requestId, {}, budget, cleared);
  if (!outcome.ok && outcome.failure.code === "UNCHECKED_ALLERGENS") return false;
  const counts = { steps: 0, tool_calls: 1, ms: Date.now() - started };
  logTurn({ request_id: requestId, outcome: "preview_only", ...counts });
  show(writer, "preview_order", {}, outcome);
  // Nothing is offered, so a later "yes" places nothing.
  await saveMemory(ctx.db, ctx.user.id, requestId, { pending: null, shown });
  const text = outcome.ok
    ? previewSummary(outcome.data as unknown as PreviewData)
    : outcome.failure.error;
  say(writer, `${text} ${NOT_PLACED}`);
  return true;
}

/** Records what the message said to avoid for this order, before anything reads the cart. */
async function hear({ ctx, message }: ReplyOptions): Promise<Heard> {
  const current = mayLift(message) ? await orderAllergens(ctx.db, ctx.user.id) : [];
  const said = readAllergies(message, current);
  let done: { added: string[]; lifted: string[] } = { added: [], lifted: [] };
  if (said) {
    const changed = await setOrderAllergens(ctx, said);
    if (!changed.ok) throw new Error(changed.message);
    done = changed.data;
  }
  const nothing = done.added.length === 0 && done.lifted.length === 0;
  const unchanged = nothing && asksRestrictionChange(message, said);
  return { ...done, unchanged, kept: said?.kept === true };
}

const TO_RESET =
  'To lift every exclusion for this order, send "reset order-only exclusions" on its own.';

/** The change in the app's own words, so it doesn't depend on the model mentioning it. */
function allergyNote({ added, lifted, kept }: Heard, live: Live | null): string | null {
  const notes: string[] = [];
  if (added.length > 0) {
    notes.push(
      `For this order I'm also avoiding ${listed(added)}. Your saved profile is unchanged.`,
    );
    const untracked = added.filter((word) => !isKnownAllergen(word));
    if (untracked.length > 0) {
      notes.push(`Twiggy has no allergen data on ${listed(untracked)}.`);
    }
    const clashes = live?.cart.items.filter((item) =>
      item.blocked.some((block) => block.code === "ALLERGEN_CONFLICT"),
    );
    if (clashes?.length) {
      const names = clashes.map((item) => item.name).join(", ");
      notes.push(`${names} in your cart can't be ordered with that.`);
    }
  }
  if (lifted.length > 0) notes.push(`I've stopped avoiding ${listed(lifted)} for this order.`);
  else if (kept && live?.cart.order_allergens?.length) notes.push(`I lifted nothing. ${TO_RESET}`);
  return notes.join(" ") || null;
}

/** Said by the app, not the model, so that no change is claimed that did not happen. */
function unchangedNote(saved: string[], live: Live | null, kept: boolean): string {
  const extra = live?.cart.order_allergens ?? [];
  return [
    "I didn't change your allergy restrictions.",
    extra.length > 0
      ? `For this order I'm also avoiding ${listed(extra)}.`
      : "I'm not avoiding anything extra for this order.",
    saved.length > 0
      ? `Your saved profile avoids ${listed(saved)}; change that on the Profile page.`
      : "",
    kept && extra.length > 0 ? TO_RESET : "",
    "I did nothing else with that message.",
  ]
    .filter(Boolean)
    .join(" ");
}

async function converse(
  writer: UIMessageStreamWriter,
  options: ReplyOptions,
  { shown, budget, cleared, pending }: Taken,
  live: Live | null,
  heard: Heard,
) {
  const { ctx, model, requestId, message, profile, signal } = options;
  const turn = createTurn({
    ctx,
    requestId,
    message,
    shown,
    budget,
    cleared,
    previous: pending,
    avoid: live?.cart.order_allergens ?? [],
  });
  const started = Date.now();
  /** Set once the model has asked for a change, which rules out trying its call again. */
  let attempted = false;
  const tokens = { input: 0, output: 0 };
  /** Why the reply did not finish, for the log. */
  let failed: { category: Category; status?: number } | null = null;
  /** This message's reads, until something is changed. */
  const reads = new Map<string, Promise<object>>();
  const repeats = new Set<string>();
  const run = (definition: (typeof MODEL_TOOLS)[number], input: object, id: string) => {
    if (!READS.has(definition.name)) {
      attempted ||= CHANGING.has(definition.name);
      reads.clear();
      return turn.call(definition, input);
    }
    const key = readKey(definition.name, input);
    const known = reads.get(key);
    if (known) {
      repeats.add(id);
      return known;
    }
    const result = turn.call(definition, input).then((output) => {
      // A failure of ours may well not happen twice.
      if ((output as Output)?.code === "INTERNAL") reads.delete(key);
      return output;
    });
    reads.set(key, result);
    return result;
  };
  const tools: ToolSet = Object.fromEntries(
    MODEL_TOOLS.map((definition) => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: definition.input,
        execute: (input, { toolCallId }) => run(definition, input as object, toolCallId),
        toModelOutput: ({ toolCallId, output }) => ({
          type: "json",
          value: JSON.parse(JSON.stringify(repeats.has(toolCallId) ? REPEATED : lean(output))),
        }),
      }),
    ]),
  );
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  /** Set when the model wrote a tool call out as text, which runs nothing. */
  let leaked = false;
  const system = instructions(profile, budget, { cleared, live: liveNote(live), now: ctx.now });
  const result = streamText({
    model: retryingOnce(model, () => attempted),
    instructions: system,
    messages: modelMessages(options, shown),
    tools,
    stopWhen: [isStepCount(MAX_STEPS), () => turn.finished || leaked],
    prepareStep: ({ steps, stepNumber }) => {
      // The last step gets no tools, so a reply can't end on a search it has no step left to
      // read. A tool called without being offered, there or below, is not run.
      if (stepNumber === MAX_STEPS - 1) {
        return { activeTools: [], instructions: `${system}\n${LAST_STEP}` };
      }
      const results = steps.flatMap((step) => step.toolResults);
      const empty = results.filter((result) => foundNothing(result.output)).length;
      if (empty < MAX_EMPTY_SEARCHES) return undefined;
      // Only the search goes, so whatever else the message asked for can still be done.
      return {
        activeTools: Object.keys(tools).filter((name) => name !== "search_restaurants"),
        instructions: `${system}\n${NO_MORE_SEARCHES}`,
      };
    },
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // The one retry there is lives with the model, where it can tell what has happened.
    maxRetries: 0,
    onStepEnd: ({ usage }) => {
      tokens.input += usage.inputTokens ?? 0;
      tokens.output += usage.outputTokens ?? 0;
    },
    onError: ({ error }) => console.error(`[${requestId}] genie ${describeError(error)}`),
  });

  let reply = "";
  let holding = false;
  let broken = false;
  let capped = false;
  /** What the model said after the budget stopped something. */
  let explanation = "";
  const muted = new Set<string>();
  /** The end of each part's text, held back in case it starts a tool call. */
  const tails = new Map<string, string>();
  const speak = (id: string, delta: string) => {
    if (!delta) return;
    reply += delta;
    if (capped) explanation += delta;
    writer.write({ type: "text-delta", id, delta });
  };
  let steps = 0;
  let emptySearches = 0;
  /** Set on a step that lacks a tool. Its words are held until they can be checked. */
  let checking = false;
  const heldWords = new Map<string, string>();
  /** The latest step wrote a call out as words. */
  let wroteCall = false;
  const pass = (id: string, delta: string) => {
    if (!checking) speak(id, delta);
    else heldWords.set(id, (heldWords.get(id) ?? "") + delta);
  };
  /** The unfinished sentence of each part. Text goes out a sentence at a time. */
  const unsaid = new Map<string, string>();
  const emit = (id: string, delta: string) => {
    const sentences = ((unsaid.get(id) ?? "") + delta).split(SENTENCE_END);
    unsaid.set(id, sentences.pop()!);
    for (const sentence of sentences) if (!NARRATION.test(sentence)) pass(id, sentence);
  };
  const finish = (id: string) => {
    const rest = unsaid.get(id);
    unsaid.delete(id);
    if (rest && !NARRATION.test(rest)) pass(id, rest);
  };
  const release = (id: string) => {
    finish(id);
    const words = heldWords.get(id);
    if (words === undefined) return;
    heldWords.delete(id);
    if (CALL_AS_TEXT.test(words)) wroteCall = true;
    else speak(id, words);
  };
  const chunks = toUIMessageStream({
    stream: result.stream,
    sendStart: false,
    sendFinish: false,
    sendReasoning: false,
    onError: (error) => {
      failed = classify(error);
      return failureText[failed.category];
    },
  });
  /** A refusal in the app's words. */
  const refusal = () => {
    const why = turn.refusal();
    if (!why) return null;
    const done = turn.changed || heard.added.length > 0 || heard.lifted.length > 0;
    return `${done ? "Not done:" : "Nothing was changed."} ${why}`;
  };
  /** Said before an error, which is the last thing the browser reads. */
  const explain = () => {
    for (const id of [...unsaid.keys()]) finish(id);
    const why = reply.trim() ? null : refusal();
    if (why) say(writer, why);
  };
  let toolCalls = 0;
  const log = (outcome: TurnLog["outcome"]) =>
    logTurn({
      request_id: requestId,
      outcome,
      ...(failed as { category: Category; status?: number } | null),
      model: typeof model === "string" ? model : model.modelId,
      steps,
      tool_calls: toolCalls,
      ms: Date.now() - started,
      ...(tokens.input + tokens.output > 0 && {
        input_tokens: tokens.input,
        output_tokens: tokens.output,
      }),
    });
  for await (const chunk of chunks) {
    if (chunk.type === "tool-input-available") toolCalls += 1;
    if (chunk.type === "abort") {
      broken = true;
      console.error(`[${requestId}] genie ${signal?.aborted ? "stopped" : "timed out"}`);
      if (!signal?.aborted) failed = { category: "timeout" };
      explain();
      writer.write({ type: "error", errorText: failureText[signal?.aborted ? "internal" : "timeout"] });
      continue;
    }
    if (chunk.type === "error") {
      broken = true;
      explain();
    }
    if (chunk.type === "tool-output-available") {
      const output = chunk.output as Output;
      // Once a change is held, what the model says about it is dropped: the app asks instead.
      if (output?.held === true) holding = true;
      if (output?.code === "OVER_BUDGET") capped = true;
      if (foundNothing(chunk.output)) emptySearches += 1;
    }
    if (chunk.type === "start-step") {
      steps += 1;
      checking = steps === MAX_STEPS || emptySearches >= MAX_EMPTY_SEARCHES;
      wroteCall = false;
    }
    if (chunk.type === "text-start" && holding) muted.add(chunk.id);
    const isText =
      chunk.type === "text-start" || chunk.type === "text-delta" || chunk.type === "text-end";
    if (isText && (muted.has(chunk.id) || leaked)) continue;
    if (chunk.type === "text-delta") {
      const screened = screen((tails.get(chunk.id) ?? "") + chunk.delta);
      tails.set(chunk.id, screened.held);
      emit(chunk.id, screened.clear);
      leaked = screened.leaked;
      // Nothing from the marker on is shown, so the part it was in is closed here.
      if (leaked) {
        release(chunk.id);
        writer.write({ type: "text-end", id: chunk.id });
      }
      continue;
    }
    if (chunk.type === "text-end") {
      emit(chunk.id, tails.get(chunk.id) ?? "");
      release(chunk.id);
    }
    writer.write(chunk);
  }

  if (leaked && !broken) {
    broken = true;
    console.error(`[${requestId}] genie sent a tool call as text`);
    failed = { category: "provider" };
    explain();
    writer.write({ type: "error", errorText: failureText.provider });
  }

  // The browser stops reading at an error, so the question would never be seen. Nothing is
  // left for a "yes" to accept.
  if (broken || signal?.aborted) {
    log(signal?.aborted ? "stopped" : "error");
    await saveMemory(ctx.db, ctx.user.id, requestId, { pending: null, shown: [] });
    return;
  }
  const previewed = await turn.settle();
  if (previewed) show(writer, "preview_order", previewed.input, previewed.outcome);
  // Saved before the question is shown, so a quick "yes" finds it.
  await saveMemory(ctx.db, ctx.user.id, requestId, turn.memory(reply));
  const silent = !reply.trim() || wroteCall;
  const closing = [
    allergyNote(heard, live),
    silent ? refusal() : null,
    turn.notice(explanation),
    turn.question(),
  ]
    .filter(Boolean)
    .join(" ");
  if (closing) say(writer, closing);
  else if (silent) say(writer, NO_REPLY);
  log("ok");
}

export function genieReply(options: ReplyOptions) {
  const { ctx, requestId, chatId, message, interrupted = false } = options;
  return createUIMessageStream({
    execute: async ({ writer }) => {
      writer.write({ type: "start" });
      const heard = await hear(options);
      // The app's state is read on every turn: the user may have used its buttons since.
      const [memory, live] = await Promise.all([
        takeMemory(ctx.db, ctx.user.id, chatId, requestId, message),
        readLive(ctx, requestId),
      ]);
      const offer = memory.pending;
      const offered =
        offer?.kind === "calls" ? offer.calls.map((call) => call.tool) : ("order" as const);
      const approval = offer && readApproval(message, offered);
      if (offer && approval) {
        const refusal = interrupted ? CUT_OFF : whyVoid(offer, memory.offeredAt, live);
        if (refusal) say(writer, refusal);
        else await acceptOffer(writer, options, offer, approval, memory.budget, live);
      } else if (heard.unchanged) {
        // The dishes last named can still be pointed at. No offer survives.
        await saveMemory(ctx.db, ctx.user.id, requestId, { pending: null, shown: memory.shown });
        say(writer, unchangedNote(options.profile.allergens, live, heard.kept));
      } else if (!previewOnly(options.message) || !(await showPreview(writer, options, memory))) {
        await converse(writer, options, memory, live, heard);
      }
      writer.write({ type: "finish", finishReason: "stop" });
    },
    onError: (error) => {
      console.error(`[${requestId}] genie ${describeError(error)}`);
      logTurn({
        request_id: requestId,
        outcome: "error",
        category: "internal",
        steps: 0,
        tool_calls: 0,
        ms: 0,
      });
      return SORRY;
    },
  });
}
