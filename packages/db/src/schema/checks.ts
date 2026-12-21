import { boolean, index, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { monitors } from "./monitors";

/** One row per completed check. High-write table; kept narrow by design. */
export const checks = pgTable(
  "checks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    ok: boolean("ok").notNull(),
    responseTimeMs: smallint("response_time_ms"),
    // true when the check succeeded but exceeded the monitor's configured
    // responseTimeThresholdMs. Slow checks still count as availability OK.
    slow: boolean("slow").notNull().default(false),
    // warning/info message for OK checks (e.g. "certificate expires in 12 days")
    // or the failure reason for failed checks (e.g. "expected 2xx, got 500",
    // structured assertion failure). null when there is nothing to report.
    message: text("message"),
    // region name reported by a regional probe worker (PROBE_REGION). null for
    // region-less checks: push heartbeats and legacy single-worker deployments.
    region: text("region"),
    checkedAt: timestamp("checked_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("checks_monitor_checked_at_idx").on(table.monitorId, table.checkedAt),
    // per-region history / latest result lookups
    index("checks_monitor_region_checked_at_idx").on(table.monitorId, table.region, table.checkedAt),
  ],
);

export type Check = typeof checks.$inferSelect;
export type NewCheck = typeof checks.$inferInsert;
