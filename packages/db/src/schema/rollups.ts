import { integer, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { monitors } from "./monitors";

/**
 * Hourly pre-aggregated check stats. Source of truth for uptime windows
 * (24h/7d/30d); raw `checks` rows are pruned after the retention window.
 */
export const checkRollupsHourly = pgTable(
  "check_rollups_hourly",
  {
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    hour: timestamp("hour", { withTimezone: true }).notNull(),
    total: integer("total").notNull(),
    ok: integer("ok").notNull(),
    avgResponseMs: integer("avg_response_ms"),
  },
  (table) => [primaryKey({ columns: [table.monitorId, table.hour] })],
);

/** Single-row watermark: last hour that has been rolled up. */
export const rollupState = pgTable("rollup_state", {
  id: integer("id").primaryKey().default(1),
  lastHour: timestamp("last_hour", { withTimezone: true }),
});

export type CheckRollup = typeof checkRollupsHourly.$inferSelect;
export type RollupState = typeof rollupState.$inferSelect;
