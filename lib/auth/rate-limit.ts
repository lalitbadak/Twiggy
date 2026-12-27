import { createHash } from "node:crypto";
import { ipAddress } from "@vercel/functions";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db";
import { rateLimits } from "../db/schema";

const MINUTE = 60 * 1000;

export const LIMITS = {
  evalToken: { route: "eval-token", limit: 60, windowMs: 60 * MINUTE },
  signup: { route: "signup", limit: 10, windowMs: 60 * MINUTE },
  login: { route: "login", limit: 10, windowMs: 15 * MINUTE },
  loginByIp: { route: "login-ip", limit: 50, windowMs: 15 * MINUTE },
  /** Per user, not per IP: every message costs a model call (P32). */
  genie: { route: "genie", limit: 30, windowMs: 10 * MINUTE },
  /** Per user: every reply read in the natural voice costs credits. */
  tts: { route: "tts", limit: 20, windowMs: 60 * MINUTE },
  /** Per user: every recording written down costs credits. */
  stt: { route: "stt", limit: 30, windowMs: 60 * MINUTE },
} as const;

type Limit = (typeof LIMITS)[keyof typeof LIMITS];

/** Vercel sets this from the connection. Locally there is none. */
export function clientIp(request: Request): string {
  return ipAddress(request) ?? "127.0.0.1";
}

/**
 * Counts one attempt in a fixed window. It is a single upsert, so parallel requests
 * cannot slip past the limit. `refund` takes the attempt back.
 */
export async function consume(db: Db, limit: Limit, subject: string, now = new Date()) {
  const key = createHash("sha256").update(`${limit.route}|${subject}`).digest("hex");
  const windowStart = new Date(Math.floor(now.getTime() / limit.windowMs) * limit.windowMs);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  return {
    allowed: row.count <= limit.limit,
    retryAfterSeconds: Math.ceil((windowStart.getTime() + limit.windowMs - now.getTime()) / 1000),
    async refund() {
      await db
        .update(rateLimits)
        .set({ count: sql`${rateLimits.count} - 1` })
        .where(and(eq(rateLimits.key, key), eq(rateLimits.windowStart, windowStart)));
    },
  };
}
