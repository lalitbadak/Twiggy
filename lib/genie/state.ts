// The guard's memory between two messages, held on the server so a browser can't forge it.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db";
import { genieState } from "../db/schema";
import type { BudgetChange } from "./budget";

/** An offer lasts as long as a confirmation id does (D5). */
export const OFFER_TTL_MS = 10 * 60 * 1000;
/** How many chats keep their stated budget. */
const MAX_BUDGET_CHATS = 20;

const budgets = z.array(z.object({ chat_id: z.string(), rupees: z.number() }));

const call = z.object({ tool: z.string(), input: z.record(z.string(), z.unknown()) });
export type Call = z.infer<typeof call>;

const pending = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("order"),
    confirmation_id: z.string(),
    total: z.number(),
    /** Set after the first yes to an order above ₹2,000. */
    asked_twice: z.boolean(),
  }),
  z.object({ kind: z.literal("calls"), calls: z.array(call).min(1) }),
]);
export type Pending = z.infer<typeof pending>;

const shownDish = z.object({ dish_id: z.string(), name: z.string(), price: z.number() });
export type ShownDish = z.infer<typeof shownDish>;

export interface Memory {
  pending: Pending | null;
  shown: ShownDish[];
}

const NOTHING: Memory = { pending: null, shown: [] };

/**
 * Starts a turn and takes what the last one left. The offer is emptied here, so it can only be
 * answered by the very next message, from the chat that showed it. A stated budget stays with
 * its chat until the user changes or clears it.
 */
export async function takeMemory(
  db: Db,
  userId: string,
  chatId: string,
  turnId: string,
  change: BudgetChange,
  now = new Date(),
): Promise<Memory & { budget: number | null }> {
  return db.transaction(async (tx) => {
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
    const budget = change === null ? before : change === "clear" ? null : change;
    const others = kept.filter((entry) => entry.chat_id !== chatId);
    const next = budget === null ? others : [...others, { chat_id: chatId, rupees: budget }];

    await tx
      .update(genieState)
      .set({ ...fresh, budgets: next.slice(-MAX_BUDGET_CHATS) })
      .where(eq(genieState.userId, userId));
    if (row.chatId !== chatId || now.getTime() - row.updatedAt.getTime() >= OFFER_TTL_MS) {
      return { ...NOTHING, budget };
    }
    return {
      budget,
      pending: pending.nullable().catch(null).parse(row.pending),
      shown: z.array(shownDish).catch([]).parse(row.shown),
    };
  });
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
    .set({ ...memory, updatedAt: now })
    .where(and(eq(genieState.userId, userId), eq(genieState.turnId, turnId)));
}
