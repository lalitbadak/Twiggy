import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE, sessionCookie, userFromBearer } from "@/lib/auth/request";
import {
  createMcpToken,
  getProfile,
  login,
  logout,
  revokeMcpTokens,
  signup,
  updateProfile,
} from "@/lib/auth/service";
import type { Db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { createTestDb } from "./helpers/test-db";

const TIMEOUT = 120_000;
const PASSWORD = "s3cret-password";

let db: Db;
let close: () => Promise<void>;
let counter = 0;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

/** A new address per call, so tests don't share rate-limit buckets. */
const freshIp = () => `10.0.0.${(counter += 1)}`;

interface Options {
  body?: unknown;
  cookie?: string;
  ip?: string;
  contentType?: string;
  method?: string;
}

function request({ body, cookie, ip, contentType, method = "POST" }: Options = {}) {
  const headers = new Headers({ "x-real-ip": ip ?? freshIp() });
  if (cookie) headers.set("cookie", cookie);
  if (body !== undefined) headers.set("content-type", contentType ?? "application/json");
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://test", {
    method,
    headers,
    body: body === undefined ? undefined : payload,
  });
}

/** The `name=value` part of a Set-Cookie header, ready to send back. */
const cookieFrom = (response: Response) => (response.headers.get("set-cookie") ?? "").split(";")[0];

const read = <T>(response: Response) => response.json() as Promise<T>;

interface Account {
  user: { id: string; email: string; profileCompleted: boolean };
}

async function createAccount(email: string) {
  const response = await signup(db, request({ body: { email, password: PASSWORD } }));
  expect(response.status).toBe(201);
  const { user } = await read<Account>(response);
  return { id: user.id, cookie: cookieFrom(response) };
}

const validProfile = {
  diet: "veg",
  allergens: ["nuts"],
  budget: 500,
  city: "bombay",
  address: "12 Example Street",
};

const saveProfile = (cookie: string, body: unknown) =>
  updateProfile(db, request({ method: "PUT", cookie, body }));
const loadProfile = (cookie: string) => getProfile(db, request({ method: "GET", cookie }));

describe("signup", () => {
  it(
    "creates an account and signs it in",
    async () => {
      const response = await signup(
        db,
        request({ body: { email: "  New.Person@Example.com ", password: PASSWORD } }),
      );

      expect(response.status).toBe(201);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const setCookie = response.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain(`${SESSION_COOKIE}=twg_`);
      expect(setCookie).toContain("; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800");
      expect(setCookie).not.toContain("Secure");

      const { user } = await read<Account>(response);
      expect(user).toMatchObject({ email: "new.person@example.com", profileCompleted: false });
      const [row] = await db.select().from(users).where(eq(users.id, user.id));
      expect(row.passwordHash).toMatch(/^scrypt\$/);
      expect(row.passwordHash).not.toContain(PASSWORD);
    },
    TIMEOUT,
  );

  it("marks the cookie Secure in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(sessionCookie("twg_x")).toContain("; Secure");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects bad input", async () => {
    const good = { email: "bad-input@example.com", password: PASSWORD };
    const requests = [
      request({ body: { ...good, email: "not-an-email" } }),
      request({ body: { ...good, password: "short" } }),
      request({ body: { ...good, password: "x".repeat(129) } }),
      request({ body: { email: good.email } }),
      request({ body: "{not json" }),
      request({ body: good, contentType: "text/plain" }),
    ];
    for (const bad of requests) {
      expect((await signup(db, bad)).status).toBe(400);
    }
  });

  it(
    "refuses a taken email, whatever its case",
    async () => {
      await createAccount("taken@example.com");
      const response = await signup(
        db,
        request({ body: { email: "TAKEN@example.com", password: PASSWORD } }),
      );
      expect(response.status).toBe(409);
      expect(response.headers.get("set-cookie")).toBeNull();
    },
    TIMEOUT,
  );

  it(
    "keeps the first password when the same email signs up again",
    async () => {
      await createAccount("kept@example.com");
      const second = { email: " Kept@Example.com ", password: "another-password" };
      expect((await signup(db, request({ body: second }))).status).toBe(409);

      const first = { email: "kept@example.com", password: PASSWORD };
      expect((await login(db, request({ body: first }))).status).toBe(200);
      expect((await login(db, request({ body: second }))).status).toBe(401);
    },
    TIMEOUT,
  );

  it(
    "allows 10 attempts an hour per address",
    async () => {
      const ip = freshIp();
      const now = new Date("2027-01-01T10:20:00Z");
      const attempt = (n: number) =>
        signup(db, request({ ip, body: { email: `bulk${n}@example.com`, password: PASSWORD } }), now);

      for (let n = 0; n < 10; n += 1) expect((await attempt(n)).status).toBe(201);
      const blocked = await attempt(10);
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("2400");
    },
    TIMEOUT,
  );
});

describe("login and logout", () => {
  it(
    "signs in with the right password and gives one message for any wrong guess",
    async () => {
      await createAccount("login@example.com");

      const ok = await login(
        db,
        request({ body: { email: "Login@Example.com", password: PASSWORD } }),
      );
      expect(ok.status).toBe(200);
      expect(ok.headers.get("cache-control")).toBe("no-store");
      expect((await loadProfile(cookieFrom(ok))).status).toBe(200);

      const wrong = await login(
        db,
        request({ body: { email: "login@example.com", password: "wrong-password" } }),
      );
      const unknown = await login(
        db,
        request({ body: { email: "nobody@example.com", password: "wrong-password" } }),
      );
      expect([wrong.status, unknown.status]).toEqual([401, 401]);
      expect(await read(wrong)).toEqual(await read(unknown));
    },
    TIMEOUT,
  );

  it(
    "blocks after 10 failures in 15 minutes, without counting successes",
    async () => {
      await createAccount("guessed@example.com");
      const ip = freshIp();
      const now = new Date("2027-01-01T10:20:00Z");
      const attempt = (password: string, from = ip, at = now) =>
        login(db, request({ ip: from, body: { email: "guessed@example.com", password } }), at);

      for (let n = 0; n < 9; n += 1) expect((await attempt("wrong-password")).status).toBe(401);
      expect((await attempt(PASSWORD)).status).toBe(200);
      expect((await attempt(PASSWORD)).status).toBe(200);
      expect((await attempt("wrong-password")).status).toBe(401);

      const blocked = await attempt(PASSWORD);
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("600");

      expect((await attempt(PASSWORD, freshIp())).status).toBe(200);
      expect((await attempt(PASSWORD, ip, new Date("2027-01-01T10:30:00Z"))).status).toBe(200);
    },
    TIMEOUT,
  );

  it(
    "blocks an address after 50 failures across all emails",
    async () => {
      await createAccount("sprayed@example.com");
      const ip = freshIp();
      const now = new Date("2027-01-01T10:20:00Z");
      const attempt = (email: string, password = "wrong-password", from = ip, at = now) =>
        login(db, request({ ip: from, body: { email, password } }), at);

      for (let n = 0; n < 10; n += 1) {
        expect((await attempt("victim@example.com")).status).toBe(401);
      }
      // Stopped by the per-email limit, so these don't count against the address.
      for (let n = 0; n < 5; n += 1) {
        expect((await attempt("victim@example.com")).status).toBe(429);
      }
      for (let n = 0; n < 39; n += 1) {
        expect((await attempt(`spray${n}@example.com`)).status).toBe(401);
      }
      // 49 failures so far. Successful sign-ins don't count either.
      expect((await attempt("sprayed@example.com", PASSWORD)).status).toBe(200);
      expect((await attempt("sprayed@example.com", PASSWORD)).status).toBe(200);
      expect((await attempt("spray-last@example.com")).status).toBe(401);

      expect((await attempt("spray-over@example.com")).status).toBe(429);
      const blocked = await attempt("sprayed@example.com", PASSWORD);
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("600");

      expect((await attempt("sprayed@example.com", PASSWORD, freshIp())).status).toBe(200);
      const later = new Date("2027-01-01T10:30:00Z");
      expect((await attempt("sprayed@example.com", PASSWORD, ip, later)).status).toBe(200);
    },
    TIMEOUT,
  );

  it(
    "ends the session on logout",
    async () => {
      const { cookie } = await createAccount("leaving@example.com");
      expect((await loadProfile(cookie)).status).toBe(200);

      const response = await logout(db, request({ cookie }));
      expect(response.status).toBe(204);
      expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
      expect((await loadProfile(cookie)).status).toBe(401);

      expect((await logout(db, request())).status).toBe(204);
    },
    TIMEOUT,
  );
});

describe("profile", () => {
  it("needs a session", async () => {
    expect((await getProfile(db, request({ method: "GET" }))).status).toBe(401);
    expect((await updateProfile(db, request({ method: "PUT", body: validProfile }))).status).toBe(
      401,
    );
  });

  it(
    "completes onboarding and stores the normalised values",
    async () => {
      const { cookie } = await createAccount("onboarding@example.com");

      const response = await saveProfile(cookie, validProfile);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const saved = {
        email: "onboarding@example.com",
        diet: "veg",
        allergens: ["peanut", "tree_nut"],
        budget: 500,
        city: "Mumbai",
        address: "12 Example Street",
        profileCompleted: true,
      };
      expect(await read(response)).toEqual(saved);
      expect(await read(await loadProfile(cookie))).toEqual(saved);
    },
    TIMEOUT,
  );

  it(
    "accepts fish, seafood and plural allergen words",
    async () => {
      const { cookie } = await createAccount("fish@example.com");
      for (const [sent, stored] of [
        [["Fish"], ["fish"]],
        [["seafood"], ["shellfish", "fish"]],
        [["Peanuts", "tree nuts"], ["peanut", "tree_nut"]],
      ]) {
        const response = await saveProfile(cookie, { ...validProfile, allergens: sent });
        expect(response.status).toBe(200);
        expect(await read(response)).toMatchObject({ allergens: stored });
      }
    },
    TIMEOUT,
  );

  it(
    "rejects invalid profiles and leaves onboarding incomplete",
    async () => {
      const { cookie } = await createAccount("invalid-profile@example.com");
      const bad = [
        { ...validProfile, diet: "vegan" },
        { ...validProfile, allergens: ["mustard"] },
        { ...validProfile, city: "Paris" },
        { ...validProfile, budget: 0 },
        { ...validProfile, budget: 99.5 },
        { ...validProfile, address: "   " },
        { ...validProfile, address: undefined },
      ];
      for (const body of bad) {
        expect((await saveProfile(cookie, body)).status).toBe(400);
      }
      expect(await read(await loadProfile(cookie))).toMatchObject({ profileCompleted: false });
    },
    TIMEOUT,
  );

  it(
    "only ever changes the signed-in user",
    async () => {
      const a = await createAccount("alice@example.com");
      const b = await createAccount("bob@example.com");

      const response = await saveProfile(a.cookie, {
        ...validProfile,
        id: b.id,
        userId: b.id,
        email: "stolen@example.com",
        isEval: true,
      });
      expect(response.status).toBe(200);

      expect(await read(await loadProfile(b.cookie))).toMatchObject({
        email: "bob@example.com",
        diet: null,
        address: null,
        profileCompleted: false,
      });
      const [alice] = await db.select().from(users).where(eq(users.id, a.id));
      expect(alice).toMatchObject({ email: "alice@example.com", isEval: false });
    },
    TIMEOUT,
  );
});

describe("MCP tokens for signed-up users", () => {
  it(
    "issues and revokes them for the signed-in user only",
    async () => {
      const a = await createAccount("mcp-a@example.com");
      const b = await createAccount("mcp-b@example.com");
      const bearer = (token: string) =>
        new Request("http://test", { headers: { authorization: `Bearer ${token}` } });
      const issue = async (cookie: string) => {
        const response = await createMcpToken(db, request({ cookie }));
        expect(response.status).toBe(201);
        expect(response.headers.get("cache-control")).toBe("no-store");
        return read<{ token: string; expiresAt: string }>(response);
      };

      const tokenA = await issue(a.cookie);
      const tokenB = await issue(b.cookie);
      expect(Date.parse(tokenA.expiresAt)).toBeGreaterThan(Date.now());
      expect((await userFromBearer(db, bearer(tokenA.token)))?.id).toBe(a.id);

      const revoked = await revokeMcpTokens(db, request({ method: "DELETE", cookie: a.cookie }));
      expect(revoked.status).toBe(204);
      expect(await userFromBearer(db, bearer(tokenA.token))).toBeNull();
      expect((await userFromBearer(db, bearer(tokenB.token)))?.id).toBe(b.id);
      expect((await loadProfile(a.cookie)).status).toBe(200);
    },
    TIMEOUT,
  );

  it("needs a session", async () => {
    expect((await createMcpToken(db, request())).status).toBe(401);
    expect((await revokeMcpTokens(db, request({ method: "DELETE" }))).status).toBe(401);
  });
});
