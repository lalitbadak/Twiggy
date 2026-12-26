import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../lib/db/schema";
import { seedCatalog } from "../lib/db/seed";

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    const totals = await seedCatalog(drizzle(pool, { schema }));
    console.log(`Seeded ${totals.restaurants} restaurants and ${totals.dishes} dishes.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
