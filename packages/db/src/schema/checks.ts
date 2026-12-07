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
    // warning/info message for OK checks (e.g. "certificate expires in 12 days").
    // null for plain checks — the column stays small in practice.
    message: text("message"),
    checkedAt: timestamp("checked_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("checks_monitor_checked_at_idx").on(table.monitorId, table.checkedAt),
  ],
);

export type Check = typeof checks.$inferSelect;
export type NewCheck = typeof checks.$inferInsert;
