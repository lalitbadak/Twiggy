import { z } from "zod";
import { normalizeAllergens } from "../commerce/allergens";
import { CITIES, canonicalCity } from "../commerce/cities";
import type { Db } from "../db";
import { dietType, users } from "../db/schema";
import { describeIssues, failure, json, readJson, tooMany } from "./http";
import { clientIp, consume, LIMITS } from "./rate-limit";
import { issueToken } from "./tokens";

// No content-type check: no cookie is involved, and graders may not set the header.
const evalBody = z.object({
  diet: z.enum(dietType.enumValues),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  city: z.string(),
  budget: z.int().positive().max(1_000_000).nullish(),
});

/** Creates a separate user for one test run and returns its MCP bearer token. */
export async function createEvalToken(db: Db, request: Request, now = new Date()) {
  const body = evalBody.safeParse(await readJson(request));
  if (!body.success) return failure(400, "INVALID_INPUT", describeIssues(body.error));
  const city = canonicalCity(body.data.city);
  if (!city) return failure(400, "INVALID_INPUT", `city must be one of: ${CITIES.join(", ")}.`);

  // Only valid requests count toward the limit.
  const attempt = await consume(db, LIMITS.evalToken, clientIp(request), now);
  if (!attempt.allowed) return tooMany(attempt.retryAfterSeconds);

  const { token } = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        isEval: true,
        diet: body.data.diet,
        allergens: normalizeAllergens(body.data.allergens),
        city,
        budget: body.data.budget ?? null,
        profileCompleted: true,
      })
      .returning({ id: users.id });
    return issueToken(tx, user.id, "mcp", now);
  });
  return json({ token });
}
