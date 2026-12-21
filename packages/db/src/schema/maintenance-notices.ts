import { index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { maintenanceWindows } from "./maintenance-windows";

/**
 * Public maintenance announcements, one row per (window, occurrence).
 *
 * The monitor worker inserts a row when a maintenance window becomes active
 * (also on worker startup during an already-active window) and stamps
 * resolvedAt when the occurrence ends. The unique (window_id,
 * occurrence_starts_at) key makes start announcements idempotent across
 * multiple workers and across weekly recurring occurrences; the atomic
 * resolved_at update makes the end announcement single-owner as well.
 *
 * `name` snapshots the window name at announcement time so history stays
 * stable if the window is later renamed; deleting the window cascades its
 * notices.
 */
export const maintenanceNotices = pgTable(
  "maintenance_notices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    windowId: uuid("window_id")
      .notNull()
      .references(() => maintenanceWindows.id, { onDelete: "cascade" }),
    occurrenceStartsAt: timestamp("occurrence_starts_at", { withTimezone: true }).notNull(),
    occurrenceEndsAt: timestamp("occurrence_ends_at", { withTimezone: true }).notNull(),
    name: text("name").notNull(),
    announcedAt: timestamp("announced_at", { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => [
    unique("maintenance_notice_occurrence_unique").on(table.windowId, table.occurrenceStartsAt),
    index("maintenance_notices_occurrence_idx").on(table.occurrenceStartsAt),
  ],
);

export type MaintenanceNotice = typeof maintenanceNotices.$inferSelect;
export type NewMaintenanceNotice = typeof maintenanceNotices.$inferInsert;
