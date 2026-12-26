import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";

/** Nothing connects here: a pool only opens a connection for a query. */
const CONNECTION = "postgres://pool_user:pool_secret@db.example.invalid:5432/pool_database";

let pool: Pool;

beforeAll(() => {
  vi.stubEnv("DATABASE_URL", CONNECTION);
  pool = (getDb() as unknown as { $client: Pool }).$client;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

/** What pg-pool emits when an idle connection fails: the error, carrying its client. */
function dropIdleConnection(message: string) {
  const client = new Client({ connectionString: CONNECTION });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    pool.emit("error", Object.assign(new Error(message), { client }), client);
    return log.mock.calls;
  } finally {
    log.mockRestore();
  }
}

describe("idle connection errors", () => {
  it("are handled, and only the message is logged", () => {
    // Without a listener, emit() would throw here.
    expect(dropIdleConnection("Connection terminated unexpectedly")).toEqual([
      ["Idle database connection dropped: Connection terminated unexpectedly"],
    ]);
  });

  it("never log the host, user, database or password", () => {
    const calls = dropIdleConnection(
      'db.example.invalid rejected pool_user with pool_secret on "pool_database"',
    );
    expect(calls).toEqual([
      ['Idle database connection dropped: *** rejected *** with *** on "***"'],
    ]);
  });
});
