import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db";
import { genieState } from "../db/schema";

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
