import { migrateDb } from "./migrate";
import { createDb } from "./index";

/** CLI entry for CI/manual runs: DATABASE_URL=... pnpm --filter @staysgreen/db migrate:run */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const { db, pool } = createDb(url);
try {
  await migrateDb(db);
  console.log("migrations applied");
} finally {
  await pool.end();
}
