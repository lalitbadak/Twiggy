import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import * as schema from "./schema";

/** Shared by the Postgres pool used in the app and the PGlite database used in tests. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const store = globalThis as typeof globalThis & { twiggyDb?: Db };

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
    attachDatabasePool(pool);
    store.twiggyDb = drizzle(pool, { schema });
  }
  return store.twiggyDb;
}
