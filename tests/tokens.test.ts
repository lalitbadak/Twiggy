import { createHash } from "node:crypto";
import { requireBearerAuth } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  mcpTokenVerifier,
  SESSION_COOKIE,
  userFromBearer,
  userFromSession,
} from "@/lib/auth/request";
import {
  findUserByToken,
  issueToken,
  revokeAllTokens,
  revokeToken,
  TOKEN_TTL_MS,
} from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import { authTokens, users } from "@/lib/db/schema";
import { createTestDb } from "./helpers/test-db";

const TIMEOUT = 120_000;
const DAY = 24 * 60 * 60 * 1000;

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

async function newUser() {
  const [user] = await db.insert(users).values({}).returning();
  return user.id;
}

const withCookie = (token: string) =>
  new Request("http://test", { headers: { cookie: `a=1; ${SESSION_COOKIE}=${token}` } });
const withBearer = (token: string) =>
  new Request("http://test", { headers: { authorization: `Bearer ${token}` } });

describe("tokens", () => {
  it("stores only a hash of the token", async () => {
    const userId = await newUser();
    const now = new Date();
    const { token, expiresAt } = await issueToken(db, userId, "mcp", now);

    expect(token).toMatch(/^twg_[A-Za-z0-9_-]{43}$/);
    expect(expiresAt.getTime()).toBe(now.getTime() + TOKEN_TTL_MS);
    const [row] = await db.select().from(authTokens).where(eq(authTokens.userId, userId));
    expect(row.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it("resolves each token to its own user only", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const tokenA = (await issueToken(db, a, "mcp")).token;
    const tokenB = (await issueToken(db, b, "mcp")).token;

    expect((await findUserByToken(db, tokenA, "mcp"))?.user.id).toBe(a);
    expect((await findUserByToken(db, tokenB, "mcp"))?.user.id).toBe(b);
    expect(await findUserByToken(db, `${tokenA}x`, "mcp")).toBeNull();
    expect(await findUserByToken(db, tokenA.slice(4), "mcp")).toBeNull();
    expect(await findUserByToken(db, "", "mcp")).toBeNull();
  });

  it("rejects expired tokens", async () => {
    const userId = await newUser();
    const old = await issueToken(db, userId, "mcp", new Date(Date.now() - 8 * DAY));
    const recent = await issueToken(db, userId, "mcp", new Date(Date.now() - 6 * DAY));

    expect(await findUserByToken(db, old.token, "mcp")).toBeNull();
    expect(await findUserByToken(db, recent.token, "mcp")).not.toBeNull();
    expect(await findUserByToken(db, recent.token, "mcp", recent.expiresAt)).toBeNull();
  });

  it("rejects revoked tokens, one at a time or all of a kind", async () => {
    const userId = await newUser();
    const first = (await issueToken(db, userId, "mcp")).token;
    const second = (await issueToken(db, userId, "mcp")).token;
    const session = (await issueToken(db, userId, "session")).token;

    await revokeToken(db, first, "mcp");
    expect(await findUserByToken(db, first, "mcp")).toBeNull();
    expect(await findUserByToken(db, second, "mcp")).not.toBeNull();

    await revokeAllTokens(db, userId, "mcp");
    expect(await findUserByToken(db, second, "mcp")).toBeNull();
    expect(await findUserByToken(db, session, "session")).not.toBeNull();
  });

  it("takes session tokens from the cookie and MCP tokens from the header, never crossed", async () => {
    const userId = await newUser();
    const session = (await issueToken(db, userId, "session")).token;
    const mcp = (await issueToken(db, userId, "mcp")).token;

    expect((await userFromSession(db, withCookie(session)))?.id).toBe(userId);
    expect((await userFromBearer(db, withBearer(mcp)))?.id).toBe(userId);

    expect(await userFromSession(db, withCookie(mcp))).toBeNull();
    expect(await userFromSession(db, withBearer(session))).toBeNull();
    expect(await userFromBearer(db, withBearer(session))).toBeNull();
    expect(await userFromBearer(db, withCookie(mcp))).toBeNull();
  });
});

describe("MCP SDK bearer auth", () => {
  const guard = () => requireBearerAuth({ verifier: mcpTokenVerifier(db) });

  it("passes a valid MCP token through with its user", async () => {
    const userId = await newUser();
    const { token, expiresAt } = await issueToken(db, userId, "mcp");

    const result = await guard()(withBearer(token));
    expect(result).not.toBeInstanceOf(Response);
    expect(result).toMatchObject({
      clientId: userId,
      expiresAt: Math.floor(expiresAt.getTime() / 1000),
    });
  });

  it("answers 401 for a missing, unknown or wrong-kind token", async () => {
    const userId = await newUser();
    const session = (await issueToken(db, userId, "session")).token;

    const requests = [new Request("http://test"), withBearer("twg_nope"), withBearer(session)];
    for (const request of requests) {
      const result = await guard()(request);
      expect(result).toBeInstanceOf(Response);
      expect((result as Response).status).toBe(401);
    }
  });
});
