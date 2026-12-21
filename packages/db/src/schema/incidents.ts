import { index, integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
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
    /**
     * Alert reminders: number of reminder notifications already claimed for
     * this incident, when the next one is due (null = no reminder scheduled,
     * e.g. policy off, acknowledged/resolved or max reached), and when the
     * last reminder was sent.
     */
    remindersSent: integer("reminders_sent").notNull().default(0),
    nextReminderAt: timestamp("next_reminder_at", { withTimezone: true }),
    lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
    /** Short root-cause summary (≤ 500 chars, API-validated). */
    rootCause: text("root_cause"),
    /** Postmortem write-up (Markdown rendered safely on public pages once published). */
    postmortem: text("postmortem"),
    /** When the postmortem was made public on status pages (null = private). */
    postmortemPublishedAt: timestamp("postmortem_published_at", { withTimezone: true }),
  },
  (table) => [
    index("incidents_monitor_started_at_idx").on(table.monitorId, table.startedAt),
    index("incidents_next_reminder_at_idx").on(table.nextReminderAt),
  ],
);

export type Incident = typeof incidents.$inferSelect;
export type NewIncident = typeof incidents.$inferInsert;
