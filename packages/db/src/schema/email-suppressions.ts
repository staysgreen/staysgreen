import { index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";
import { workspaces } from "./workspaces";

/**
 * Workspace-scoped e-mail suppression list. Addresses stored here are skipped
 * by every automated e-mail send (status-page subscriber notifications, weekly
 * digests and monitor alert e-mails). Addresses are normalized to lowercase +
 * trimmed before insert; the UNIQUE(workspace_id, email) constraint makes
 * duplicate inserts idempotent.
 *
 * `reason` is free-form for operator context ("manual", "hard_bounce",
 * "complaint", …); `created_by` is null for automatic (worker) suppressions.
 */
export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    reason: text("reason").notNull().default("manual"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("email_suppression_unique").on(table.workspaceId, table.email),
    index("email_suppressions_workspace_id_idx").on(table.workspaceId),
  ],
);

export type EmailSuppression = typeof emailSuppressions.$inferSelect;
export type NewEmailSuppression = typeof emailSuppressions.$inferInsert;
