import { index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./workspaces";

/**
 * Recurrence strategy for a maintenance window:
 * - "none": one-shot — active between startsAt and endsAt exactly once
 * - "weekly": startsAt/endsAt act as a weekly template — the window repeats
 *   every 7 days starting from the first start (same time-of-day, same
 *   duration). Durations longer than 7 days are rejected at the API layer so
 *   the template stays unambiguous.
 */
export const maintenanceRecurrence = pgEnum("maintenance_recurrence", ["none", "weekly"]);

/**
 * Scheduled silence for monitors. Workspace-scoped; monitors are scoped via an
 * array column (NULL/empty = every monitor in the workspace) — one indexed
 * query answers "is this monitor in maintenance right now" on the check path
 * (see isMonitorInMaintenance in ops.ts).
 */
export const maintenanceWindows = pgTable(
  "maintenance_windows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    recurrence: maintenanceRecurrence("recurrence").notNull().default("none"),
    // monitor UUIDs this window silences; null/empty = all workspace monitors
    monitorIds: uuid("monitor_ids").array(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("maintenance_windows_workspace_idx").on(table.workspaceId)],
);

export type MaintenanceWindow = typeof maintenanceWindows.$inferSelect;
export type NewMaintenanceWindow = typeof maintenanceWindows.$inferInsert;
