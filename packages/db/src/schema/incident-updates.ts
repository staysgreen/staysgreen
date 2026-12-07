import { index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { incidents } from "./incidents";
import { users } from "./users";

/**
 * Incident timeline updates (statuspage-style communication during
 * incidents): an operator posts a status + message ("we are investigating",
 * "identified", "monitoring", "resolved") that appears on the dashboard
 * incident timeline and on the public status page.
 *
 * `user_id` is nullable on purpose: the worker appends a synthetic
 * "resolved" update when it auto-closes an incident (system entry, no user).
 */
export const incidentUpdateStatus = pgEnum("incident_update_status", [
  "investigating",
  "identified",
  "monitoring",
  "resolved",
]);

export const incidentUpdates = pgTable(
  "incident_updates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    incidentId: uuid("incident_id")
      .notNull()
      .references(() => incidents.id, { onDelete: "cascade" }),
    /** Author; null for system-generated updates (auto-resolve). */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    status: incidentUpdateStatus("status").notNull(),
    /** Required human-readable update text (≤ 2000 chars, enforced by API validation). */
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // timelines are always read per incident, oldest→newest (public) or
    // newest→oldest (dashboard) — the composite index serves both orderings
    index("incident_updates_incident_created_at_idx").on(table.incidentId, table.createdAt),
  ],
);

export type IncidentUpdate = typeof incidentUpdates.$inferSelect;
export type NewIncidentUpdate = typeof incidentUpdates.$inferInsert;
