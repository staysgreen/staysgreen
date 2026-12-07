import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";
import { workspaces } from "./workspaces";

/**
 * Workspace audit trail. Rows are appended by the API on mutating actions
 * (monitor/status-page/member/invite/maintenance changes) and pruned by the
 * worker after AUDIT_LOG_RETENTION_DAYS (default 90).
 *
 * - user_id is nullable with ON DELETE SET NULL: a deleted user's actions
 *   stay in the trail, the actor simply reads as "unknown".
 * - metadata holds small structured extras (name, role, changes) — display
 *   data lives here so the UI never has to join the (possibly deleted)
 *   target rows.
 * - (workspace_id, created_at) serves the admin read path: newest-first with
 *   a created_at cursor.
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Dotted action name, e.g. "monitor.created", "member.role_changed". */
    action: text("action").notNull(),
    /** Coarse target kind: "monitor" | "status_page" | "member" | "invite" | "maintenance_window". */
    targetType: text("target_type"),
    targetId: uuid("target_id"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("audit_logs_workspace_created_idx").on(table.workspaceId, table.createdAt)],
);

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
