import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Database } from "./index";

const here = dirname(fileURLToPath(import.meta.url));
/** SQL migration files live in packages/db/drizzle, committed to the repo. */
const migrationsFolder = join(here, "..", "drizzle");

/**
 * Applies all pending migrations. Idempotent: tracks applied migrations in
 * the `_monitoring_oss_migrations` table and runs nothing when up to date.
 *
 * Called automatically on backend (apps/api) startup — self-host users
 * never run a migration command by hand.
 */
export async function migrateDb(db: Database["db"]): Promise<void> {
  await migrate(db, { migrationsFolder });
}
