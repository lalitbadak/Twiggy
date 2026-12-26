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
import { LARGE_ORDER_RUPEES } from "../commerce/orders";
import type { ProfileData } from "../commerce/profile";
import type { CommerceContext } from "../commerce/types";
import { budgetChange } from "./budget";
import { applyCalls, createTurn, doneText, MODEL_TOOLS } from "./guard";
import { isCleanYes } from "./intent";
import { instructions } from "./prompt";
import { saveMemory, takeMemory, type Pending, type ShownDish } from "./state";

export const MAX_STEPS = 6;
export const MAX_HISTORY = 20;
const TIMEOUT_MS = 45_000;
const MAX_OUTPUT_TOKENS = 800;
const SORRY = "Genie could not finish that. Please try again.";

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
}

function say(writer: UIMessageStreamWriter, text: string) {
  const id = crypto.randomUUID();
  writer.write({ type: "text-start", id });
  writer.write({ type: "text-delta", id, delta: text });
  writer.write({ type: "text-end", id });
}

/** The history, with the ids of the dishes the last reply named so "the second one" works. */
function modelMessages({ history, message }: ReplyOptions, shown: ShownDish[]): ModelMessage[] {
  const past = history.slice(-MAX_HISTORY);
  const last = past.findLastIndex((entry) => entry.role === "assistant");
  const ids = shown.map((dish) => `${dish.dish_id} "${dish.name}" ₹${dish.price}`).join("; ");
  return [
    ...past.map(({ role, text }, i) => ({
      role,
      content: i === last && ids ? `${text}\n[Dishes named above: ${ids}]` : text,
    })),
    { role: "user" as const, content: message },
  ];
}

/** What the last turns left for this one. */
type Remembered = Awaited<ReturnType<typeof takeMemory>>;

async function acceptOffer(
  writer: UIMessageStreamWriter,
  options: ReplyOptions,
  offer: Pending,
  budget: number | null,
) {
  const { ctx, requestId } = options;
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
  const results = await applyCalls(ctx, calls, requestId, budget);
  const failed = results.find((result) => !result.outcome.ok);
  // Show only what stands: after a failure the earlier calls were rolled back.
  for (const { call, outcome } of failed ? [failed] : results) {
    const toolCallId = crypto.randomUUID();
    writer.write({
      type: "tool-input-available",
      toolCallId,
      toolName: call.tool,
      input: call.input,
    });
    writer.write({
      type: "tool-output-available",
      toolCallId,
      output: outcome.ok ? outcome.data : outcome.failure,
    });
  }
  say(
    writer,
    failed && !failed.outcome.ok
      ? `Nothing was changed. ${failed.outcome.failure.error}`
      : doneText(results),
  );
}

const isHeld = (output: unknown) => (output as { held?: boolean } | null)?.held === true;

async function converse(
  writer: UIMessageStreamWriter,
  options: ReplyOptions,
  { shown, budget }: Remembered,
) {
  const { ctx, model, requestId, message, profile } = options;
  const turn = createTurn({ ctx, requestId, message, shown, budget });
  const tools: ToolSet = Object.fromEntries(
    MODEL_TOOLS.map((definition) => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: definition.input,
        execute: (input) => turn.call(definition, input),
      }),
    ]),
  );
  const result = streamText({
    model,
    instructions: instructions(profile, budget),
    messages: modelMessages(options, shown),
    tools,
    stopWhen: [isStepCount(MAX_STEPS), () => turn.finished],
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    maxRetries: 1,
    onError: ({ error }) => console.error(`[${requestId}] genie ${describeError(error)}`),
  });

  let reply = "";
  let holding = false;
  const muted = new Set<string>();
  const chunks = toUIMessageStream({
    stream: result.stream,
    sendStart: false,
    sendFinish: false,
    sendReasoning: false,
    onError: () => SORRY,
  });
  for await (const chunk of chunks) {
    if (chunk.type === "abort") {
      console.error(`[${requestId}] genie timed out`);
      writer.write({ type: "error", errorText: SORRY });
      continue;
    }
    // Once a change is held, what the model says about it is dropped: the app asks instead.
    if (chunk.type === "tool-output-available" && isHeld(chunk.output)) holding = true;
    if (chunk.type === "text-start" && holding) muted.add(chunk.id);
    const isText =
      chunk.type === "text-start" || chunk.type === "text-delta" || chunk.type === "text-end";
    if (isText && muted.has(chunk.id)) continue;
    if (chunk.type === "text-delta") reply += chunk.delta;
    writer.write(chunk);
  }

  // Saved before the question is shown, so a quick "yes" finds it.
  await saveMemory(ctx.db, ctx.user.id, requestId, turn.memory(reply));
  const closing = [turn.notice(), turn.question()].filter(Boolean).join(" ");
  if (closing) say(writer, closing);
}

export function genieReply(options: ReplyOptions) {
  const { ctx, requestId, chatId, message } = options;
  return createUIMessageStream({
    execute: async ({ writer }) => {
      writer.write({ type: "start" });
      const change = budgetChange(message);
      const memory = await takeMemory(ctx.db, ctx.user.id, chatId, requestId, change);
      if (memory.pending && isCleanYes(message)) {
        await acceptOffer(writer, options, memory.pending, memory.budget);
      } else {
        await converse(writer, options, memory);
      }
      writer.write({ type: "finish" });
    },
    onError: (error) => {
      console.error(`[${requestId}] genie ${describeError(error)}`);
      return SORRY;
    },
  });
}
