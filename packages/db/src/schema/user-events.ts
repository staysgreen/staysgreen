import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";
import { workspaces } from "./workspaces";

/**
 * In-app notification center events ("bell"). One row per recipient:
 * workspace-wide events are fanned out to every member (optionally excluding
 * the actor) by the API's notify() helper and the monitor worker's fan-out
 * op, so each user reads and marks their own rows independently.
 */
export const userEvents = pgTable(
  "user_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Event kind: incident.opened | incident.resolved | invite.accepted | member.role_changed | maintenance.created */
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    /** Dashboard-relative path to act on (e.g. "/monitors/<id>"). */
    link: text("link"),
    /** Set when the recipient marks the event read (single or read-all). */
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("user_events_user_id_idx").on(table.userId),
    index("user_events_workspace_id_idx").on(table.workspaceId),
    // The bell list paginates newest-first per user; this composite covers it.
    index("user_events_user_created_idx").on(table.userId, table.createdAt),
  ],
);

export type UserEvent = typeof userEvents.$inferSelect;
export type NewUserEvent = typeof userEvents.$inferInsert;
