import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db";
import { authTokens, users } from "../db/schema";

export type TokenKind = "session" | "mcp";

export const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PREFIX = "twg_";

/** Tokens are long and random, so a fast hash is enough and allows lookup by hash. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Returns the token once. Only its hash is stored. */
export async function issueToken(db: Db, userId: string, kind: TokenKind, now = new Date()) {
  const token = PREFIX + randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + TOKEN_TTL_MS);
  await db.insert(authTokens).values({ userId, kind, tokenHash: hashToken(token), expiresAt });
  return { token, expiresAt };
}

/** The token's user, if the token is of this kind, unexpired and not revoked. */
export async function findUserByToken(db: Db, token: string, kind: TokenKind, now = new Date()) {
  if (!token.startsWith(PREFIX)) return null;
  const [row] = await db
    .select({ user: users, expiresAt: authTokens.expiresAt })
    .from(authTokens)
    .innerJoin(users, eq(authTokens.userId, users.id))
    .where(
      and(
        eq(authTokens.tokenHash, hashToken(token)),
        eq(authTokens.kind, kind),
        isNull(authTokens.revokedAt),
        gt(authTokens.expiresAt, now),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function revokeToken(db: Db, token: string, kind: TokenKind, now = new Date()) {
  await db
    .update(authTokens)
    .set({ revokedAt: now })
    .where(
      and(
        eq(authTokens.tokenHash, hashToken(token)),
        eq(authTokens.kind, kind),
        isNull(authTokens.revokedAt),
      ),
    );
}

export async function revokeAllTokens(db: Db, userId: string, kind: TokenKind, now = new Date()) {
  await db
    .update(authTokens)
    .set({ revokedAt: now })
    .where(
      and(eq(authTokens.userId, userId), eq(authTokens.kind, kind), isNull(authTokens.revokedAt)),
    );
}
