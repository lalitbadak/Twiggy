// The guard's memory between two messages, held on the server so a browser can't forge it.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { voidPreviews } from "../commerce/orders";
import type { Db } from "../db";
import { genieState } from "../db/schema";
import { readBudget } from "./budget";

/** An offer lasts as long as a confirmation id does (D5). */
export const OFFER_TTL_MS = 10 * 60 * 1000;
/** How many chats keep their stated budget. */
const MAX_BUDGET_CHATS = 20;

const budgets = z.array(z.object({ chat_id: z.string(), rupees: z.number() }));

const call = z.object({ tool: z.string(), input: z.record(z.string(), z.unknown()) });
export type Call = z.infer<typeof call>;

/** Set by `markOfferStale` when the cart or profile changes after the offer was made. */
const stale = z.boolean().optional();

const pending = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("order"),
    confirmation_id: z.string(),
    total: z.number(),
    /** Set after the first yes to an order above ₹2,000. */
    asked_twice: z.boolean(),
    stale,
  }),
  z.object({
    kind: z.literal("calls"),
    calls: z.array(call).min(1),
    /** The cart the calls were offered on, to catch a change made while the reply streamed. */
    cart_version: z.number().optional(),
    /** The request asked for the order preview too, to follow the change. */
    then_preview: z.boolean().optional(),
    /** It also said not to order, so that preview asks nothing. */
    no_order: z.boolean().optional(),
    stale,
  }),
]);
export type Pending = z.infer<typeof pending>;

const shownDish = z.object({
  dish_id: z.string(),
  name: z.string(),
  price: z.number(),
  restaurant_id: z.string().optional(),
  /** Its place in the list the reply gave, so "the first one" means something. */
  nth: z.number().optional(),
});
export type ShownDish = z.infer<typeof shownDish>;

export interface Memory {
  pending: Pending | null;
  shown: ShownDish[];
}

export interface Taken extends Memory {
  /** The budget that holds for this message. */
  budget: number | null;
  /** This message dropped the budget. */
  cleared: boolean;
  /** When the offer was made, if there is one. */
  offeredAt: Date | null;
}

/**
 * Starts a turn and takes what the last one left. The offer is emptied here, so it can only be
 * answered by the very next message, from the chat that showed it. A stated budget stays with
 * its chat until the user changes or clears it. A new or lower one ends every preview not yet
 * used, since none was checked against it.
 */
export async function takeMemory(
  db: Db,
  userId: string,
  chatId: string,
  turnId: string,
  message: string,
  now = new Date(),
): Promise<Taken> {
  let tighter = false;
  const result = await db.transaction(async (tx): Promise<Taken> => {
    const fresh = { chatId, turnId, pending: null, shown: [], updatedAt: now };
    await tx.insert(genieState).values({ userId, ...fresh }).onConflictDoNothing();
    // Two messages at once take turns here, so one offer can't be accepted twice.
    const [row] = await tx
      .select()
      .from(genieState)
      .where(eq(genieState.userId, userId))
      .for("update");

    const kept = budgets.catch([]).parse(row.budgets);
    const before = kept.find((entry) => entry.chat_id === chatId)?.rupees ?? null;
    const { stored, cap, cleared } = readBudget(message, before);
    tighter = stored !== null && (before === null || stored < before);
    const others = kept.filter((entry) => entry.chat_id !== chatId);
    const next = stored === null ? others : [...others, { chat_id: chatId, rupees: stored }];

    await tx
      .update(genieState)
      .set({ ...fresh, budgets: next.slice(-MAX_BUDGET_CHATS) })
      .where(eq(genieState.userId, userId));
    const taken = { budget: cap, cleared };
    if (row.chatId !== chatId || now.getTime() - row.updatedAt.getTime() >= OFFER_TTL_MS) {
      return { ...taken, pending: null, shown: [], offeredAt: null };
    }
    const offer = pending.nullable().catch(null).parse(row.pending);
    return {
      ...taken,
      pending: offer,
      shown: z.array(shownDish).catch([]).parse(row.shown),
      offeredAt: offer && row.updatedAt,
    };
  });
  // A transaction of its own: place_order locks the cart first and then this row.
  if (tighter) await db.transaction((tx) => voidPreviews(tx, userId));
  return result;
}

/** Saves this turn's offer, unless a newer message has started since. */
export async function saveMemory(
  db: Db,
  userId: string,
  turnId: string,
  memory: Memory,
  now = new Date(),
) {
  await db
    .update(genieState)
    .set({ pending: memory.pending, shown: memory.shown, updatedAt: now })
    .where(and(eq(genieState.userId, userId), eq(genieState.turnId, turnId)));
}
