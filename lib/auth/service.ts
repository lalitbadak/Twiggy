import { eq } from "drizzle-orm";
import { z } from "zod";
import { ALLERGENS, isKnownAllergen, normalizeAllergens } from "../commerce/allergens";
import { CITIES, canonicalCity } from "../commerce/cities";
import { forgetShown, markOfferStale } from "../commerce/offers";
import { voidPreviews } from "../commerce/orders";
import type { Db } from "../db";
import { dietType, users } from "../db/schema";
import {
  describeIssues,
  empty,
  failure,
  isJsonRequest,
  json,
  readJson,
  tooMany,
} from "./http";
import { hashPassword, verifyAgainstNothing, verifyPassword } from "./password";
import { clientIp, consume, LIMITS } from "./rate-limit";
import { clearedSessionCookie, sessionCookie, sessionTokenFrom, userFromSession } from "./request";
import { issueToken, revokeAllTokens, revokeToken } from "./tokens";

type User = typeof users.$inferSelect;

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const signupBody = z.object({ email, password: z.string().min(8).max(128) });
const loginBody = z.object({ email, password: z.string().min(1).max(128) });
const profileBody = z.object({
  diet: z.enum(dietType.enumValues),
  allergens: z.array(z.string().max(40)).max(20),
  budget: z.int().positive().max(1_000_000),
  city: z.string(),
  address: z.string().trim().min(1).max(300),
});

const account = (user: User) => ({
  id: user.id,
  email: user.email,
  profileCompleted: user.profileCompleted,
});

const profile = (user: User) => ({
  email: user.email,
  diet: user.diet,
  allergens: user.allergens,
  budget: user.budget,
  city: user.city,
  address: user.address,
  profileCompleted: user.profileCompleted,
});

export async function signup(db: Db, request: Request, now = new Date()) {
  if (!isJsonRequest(request)) return failure(400, "INVALID_INPUT", "Send a JSON body.");
  const body = signupBody.safeParse(await readJson(request));
  if (!body.success) {
    const rule = "Enter a valid email and a password of 8 to 128 characters.";
    return failure(400, "INVALID_INPUT", rule);
  }
  const attempt = await consume(db, LIMITS.signup, clientIp(request), now);
  if (!attempt.allowed) return tooMany(attempt.retryAfterSeconds);

  const passwordHash = await hashPassword(body.data.password);
  const created = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email: body.data.email, passwordHash })
      .onConflictDoNothing({ target: users.email })
      .returning();
    if (!user) return null;
    return { user, session: await issueToken(tx, user.id, "session", now) };
  });
  if (!created) return failure(409, "EMAIL_TAKEN", "That email is already registered.");
  return json({ user: account(created.user) }, 201, {
    "Set-Cookie": sessionCookie(created.session.token),
  });
}

export async function login(db: Db, request: Request, now = new Date()) {
  if (!isJsonRequest(request)) return failure(400, "INVALID_INPUT", "Send a JSON body.");
  const body = loginBody.safeParse(await readJson(request));
  if (!body.success) return failure(400, "INVALID_INPUT", "Enter your email and password.");

  // Count the attempt first, so parallel guesses can't slip past, then give it back on success.
  // One limit covers the address across all emails, the other this address and email.
  const ip = clientIp(request);
  const fromIp = await consume(db, LIMITS.loginByIp, ip, now);
  if (!fromIp.allowed) return tooMany(fromIp.retryAfterSeconds);
  const forEmail = await consume(db, LIMITS.login, `${ip}|${body.data.email}`, now);
  if (!forEmail.allowed) {
    // No password gets checked, so this doesn't count against the address.
    await fromIp.refund();
    return tooMany(forEmail.retryAfterSeconds);
  }

  const [user] = await db.select().from(users).where(eq(users.email, body.data.email)).limit(1);
  const matches = user?.passwordHash
    ? await verifyPassword(body.data.password, user.passwordHash)
    : await verifyAgainstNothing(body.data.password);
  if (!user || !matches) {
    return failure(401, "INVALID_CREDENTIALS", "Wrong email or password.");
  }

  await fromIp.refund();
  await forEmail.refund();
  const session = await issueToken(db, user.id, "session", now);
  return json({ user: account(user) }, 200, { "Set-Cookie": sessionCookie(session.token) });
}

export async function logout(db: Db, request: Request, now = new Date()) {
  const token = sessionTokenFrom(request);
  if (token) await revokeToken(db, token, "session", now);
  return empty({ "Set-Cookie": clearedSessionCookie() });
}

export async function getProfile(db: Db, request: Request, now = new Date()) {
  const user = await userFromSession(db, request, now);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in first.");
  return json(profile(user));
}

export async function updateProfile(db: Db, request: Request, now = new Date()) {
  const user = await userFromSession(db, request, now);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in first.");
  if (!isJsonRequest(request)) return failure(400, "INVALID_INPUT", "Send a JSON body.");
  const body = profileBody.safeParse(await readJson(request));
  if (!body.success) return failure(400, "INVALID_INPUT", describeIssues(body.error));

  const city = canonicalCity(body.data.city);
  if (!city) return failure(400, "INVALID_INPUT", `city must be one of: ${CITIES.join(", ")}.`);
  const allergens = normalizeAllergens(body.data.allergens);
  const unknown = allergens.filter((allergen) => !isKnownAllergen(allergen));
  if (unknown.length > 0) {
    return failure(
      400,
      "INVALID_INPUT",
      `Unknown allergen: ${unknown.join(", ")}. Choose from: ${ALLERGENS.join(", ")}.`,
    );
  }

  // A preview and an offer Genie made depend on these four, so a change to one voids both.
  const matters = (row: typeof user) =>
    JSON.stringify([row.diet, row.allergens, row.city, row.address]);
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(users)
      .set({ ...body.data, city, allergens, profileCompleted: true })
      .where(eq(users.id, user.id))
      .returning();
    if (matters(user) !== matters(row)) {
      await voidPreviews(tx, user.id);
      await markOfferStale(tx, user.id);
    }
    return row;
  });
  if (user.city !== updated.city) await forgetShown(db, user.id);
  return json(profile(updated));
}

/** A signed-up user's token for connecting an MCP client. Shown once. */
export async function createMcpToken(db: Db, request: Request, now = new Date()) {
  const user = await userFromSession(db, request, now);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in first.");
  const { token, expiresAt } = await issueToken(db, user.id, "mcp", now);
  return json({ token, expiresAt: expiresAt.toISOString() }, 201);
}

export async function revokeMcpTokens(db: Db, request: Request, now = new Date()) {
  const user = await userFromSession(db, request, now);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in first.");
  await revokeAllTokens(db, user.id, "mcp", now);
  return empty();
}
