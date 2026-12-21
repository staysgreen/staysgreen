import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = ReturnType<typeof createDb>;

/**
 * Creates a pooled Drizzle client.
 *
 * Memory note: pool size is intentionally small by default; monitoring
 * workloads are many short queries, not a few long-held connections.
 */
export function createDb(databaseUrl: string, options?: { maxPoolSize?: number }) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: options?.maxPoolSize ?? 10,
    idleTimeoutMillis: 30_000,
  });

  const db = drizzle(pool, { schema });
  return { db, pool };
}

export * from "./schema";
export * from "./ops";
export * from "./regions";
export * from "./analytics";
export * from "./maintenance";
export * from "./digest";
export * from "./subscribers";
export * from "./suppressions";
export * from "./http-status";
export * from "./config";
export * from "./rate-limit";
export * from "./system";
export * from "./alerts";
export * from "./http-assertions";
export { migrateDb } from "./migrate";
