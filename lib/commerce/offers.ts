import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db";
import { genieState } from "../db/schema";

/**
 * The budget standing in the chat the user last spoke in (P35), or null. Previews and orders
 * made anywhere are held to it, so a button or a tool can't go past what was said in chat.
 */
export async function statedBudget(db: Db, userId: string): Promise<number | null> {
  const [row] = await db
    .select({ chatId: genieState.chatId, budgets: genieState.budgets })
    .from(genieState)
    .where(eq(genieState.userId, userId));
  const kept: unknown = row?.budgets;
  if (!Array.isArray(kept)) return null;
  const rupees: unknown = kept.find((entry) => entry?.chat_id === row.chatId)?.rupees;
  return typeof rupees === "number" ? rupees : null;
}

/** The dishes named in Genie's last reply were in the old city, so "the first one" can't mean them. */
export async function forgetShown(db: Db, userId: string) {
  await db.update(genieState).set({ shown: [] }).where(eq(genieState.userId, userId));
}

/**
 * Whatever Genie last offered was about the cart or profile as it then was. A change made
 * anywhere (web, REST, MCP) marks the offer, so a later "yes" is not acted on.
 */
export async function markOfferStale(db: Db, userId: string) {
  await db
    .update(genieState)
    .set({ pending: sql`${genieState.pending} || '{"stale":true}'::jsonb` })
    .where(and(eq(genieState.userId, userId), isNotNull(genieState.pending)));
}
