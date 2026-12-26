// Removes every row an end-to-end run created. Errors are reported by code only, because a
// database error message can carry the host or user name.
import { createHash } from "node:crypto";
import { Client } from "pg";

const key = (route: string, subject: string) =>
  createHash("sha256").update(`${route}|${subject}`).digest("hex");

export default async function teardown() {
  process.loadEnvFile(".env.local");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  const test = "email like 'e2e-%@twiggy.invalid'";
  try {
    await client.connect();
    const { rows } = await client.query<{ id: string; email: string }>(
      `select id, email from users where ${test}`,
    );
    // A local server has no client IP, so its rate limit rows are all under 127.0.0.1.
    const limits = [
      key("signup", "127.0.0.1"),
      key("login-ip", "127.0.0.1"),
      ...rows.flatMap((user) => [
        key("login", `127.0.0.1|${user.email}`),
        key("genie", user.id),
      ]),
    ];
    await client.query("delete from rate_limits where key = any($1)", [limits]);
    // Everything a user owns goes with them.
    await client.query("delete from users where id = any($1)", [rows.map((user) => user.id)]);
    const left = await client.query<{ n: number }>(
      `select count(*)::int as n from users where ${test}`,
    );
    console.log(`teardown: removed ${rows.length} test user(s), ${left.rows[0].n} left`);
  } catch (error) {
    const code = (error as { code?: string }).code ?? "unknown";
    throw new Error(`teardown failed (${code}). Remove the e2e-% users by hand.`);
  } finally {
    await client.end();
  }
}
