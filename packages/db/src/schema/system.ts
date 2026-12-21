import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Liveness heartbeats from monitor workers. One row per worker id (`WORKER_ID`
 * or `<hostname>-<pid>`), upserted in place on every scheduler loop so the
 * table is bounded by the number of workers and never grows per beat. Rows
 * that have not been seen for a few days are pruned by the worker.
 */
export const workerHeartbeats = pgTable(
  "worker_heartbeats",
  {
    workerId: text("worker_id").primaryKey(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    version: text("version"),
    region: text("region"),
  },
  (table) => [index("worker_heartbeats_last_seen_idx").on(table.lastSeenAt)],
);

export const systemAlertStatuses = ["healthy", "stale"] as const;

/**
 * Persisted meta-monitoring state: one row per alert key (currently only
 * `worker_liveness`). The API's self-monitor claims healthy↔stale transitions
 * with an atomic conditional UPDATE, so multiple API instances (or restarts)
 * notify once per transition instead of alerting on every check.
 */
export const systemAlertState = pgTable(
  "system_alert_state",
  {
    key: text("key").primaryKey(),
    status: text("status").notNull().default("healthy"),
    /** When the current status began (also the initial-grace anchor). */
    since: timestamp("since", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "system_alert_state_status_valid",
      sql`${table.status} in ('healthy', 'stale')`,
    ),
  ],
);

export type WorkerHeartbeat = typeof workerHeartbeats.$inferSelect;
export type SystemAlertState = typeof systemAlertState.$inferSelect;
