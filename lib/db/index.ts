import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool, type Client } from "pg";
import * as schema from "./schema";

/** Shared by the Postgres pool used in the app and the PGlite database used in tests. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const store = globalThis as typeof globalThis & { twiggyDb?: Db };

/**
 * An idle connection can drop at any time, and a pool error nobody listens for is an uncaught
 * exception. The error object carries the client, so only its message is logged, with the
 * client's password, host, user and database taken out.
 */
function logIdleError(error: Error, client?: Client) {
  const message = [client?.password, client?.host, client?.user, client?.database].reduce<string>(
    (text, value) => (value ? text.replaceAll(value, "***") : text),
    error.message,
  );
  console.error(`Idle database connection dropped: ${message}`);
}

/** Connects on first use, so a build needs no database. */
export function getDb(): Db {
  if (!store.twiggyDb) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    const pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 5_000,
      query_timeout: 10_000,
    });
    pool.on("error", logIdleError);
    attachDatabasePool(pool);
    store.twiggyDb = drizzle(pool, { schema });
  }
  return store.twiggyDb;
}
