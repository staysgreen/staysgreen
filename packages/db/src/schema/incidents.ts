import { index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { monitors } from "./monitors";
import { users } from "./users";

/**
 * Incident cause. Existing incidents and all availability failures are
 * `availability`; latency degradation opens a `performance` incident.
 */
export const incidentKind = pgEnum("incident_kind", [
  "availability",
  "performance",
]);

export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    kind: incidentKind("kind").notNull().default("availability"),
    message: text("message"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    /** When an operator acknowledged the incident (null = unacknowledged). */
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    /** User who acknowledged the incident. */
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Free-form operator notes. */
    notes: text("notes"),
  },
  (table) => [index("incidents_monitor_started_at_idx").on(table.monitorId, table.startedAt)],
);

export type Incident = typeof incidents.$inferSelect;
export type NewIncident = typeof incidents.$inferInsert;
