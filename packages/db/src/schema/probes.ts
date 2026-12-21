import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { monitorStatus, monitors } from "./monitors";

/**
 * Per-region schedule/claim state for regional probe workers.
 *
 * The legacy scheduler claims a due monitor ONCE globally by stamping
 * monitors.last_checked_at. Regional mode must let every configured region
 * (`PROBE_REGION`) check every monitor on its own cadence, so each
 * (monitor, region) pair gets a row here. `last_claimed_at` is stamped when a
 * worker claims the monitor and doubles as the lock stamp; the claim query
 * still locks the monitor row (FOR UPDATE SKIP LOCKED) so two workers in the
 * same region never double-check, while workers in different regions each
 * maintain their own independent due time.
 */
export const monitorProbeSchedules = pgTable(
  "monitor_probe_schedules",
  {
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    region: text("region").notNull(),
    lastClaimedAt: timestamp("last_claimed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.monitorId, table.region] }),
    // region-wide due scans traverse one region's schedule rows ordered by claim time
    index("monitor_probe_schedules_region_claimed_idx").on(table.region, table.lastClaimedAt),
  ],
);

/**
 * Persisted per-region health state (one row per monitor + region).
 *
 * `consecutive_failures` and the region's threshold-level `status` live here so
 * worker restarts never lose regional failure counts. Regional consensus
 * (decideRegionalConsensus in @staysgreen/db) reads these rows and ignores
 * stale ones outside the monitor's confirmation window. Push monitors are
 * region-less and never create rows here.
 */
export const monitorRegionStates = pgTable(
  "monitor_region_states",
  {
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    region: text("region").notNull(),
    status: monitorStatus("status").notNull().default("pending"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    // consecutive slow-but-successful checks in this region (degraded status)
    consecutiveSlow: integer("consecutive_slow").notNull().default(0),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }).notNull(),
    lastOk: boolean("last_ok").notNull(),
    lastResponseTimeMs: integer("last_response_time_ms"),
    lastError: text("last_error"),
  },
  (table) => [
    primaryKey({ columns: [table.monitorId, table.region] }),
    check("monitor_region_states_not_paused", sql`${table.status} <> 'paused'`),
  ],
);

export type MonitorProbeSchedule = typeof monitorProbeSchedules.$inferSelect;
export type NewMonitorProbeSchedule = typeof monitorProbeSchedules.$inferInsert;
export type MonitorRegionState = typeof monitorRegionStates.$inferSelect;
export type NewMonitorRegionState = typeof monitorRegionStates.$inferInsert;
